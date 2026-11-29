import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import type { GithubTarget } from "./env.ts";
import { HttpError } from "./http.ts";

/**
 * Where content is read from and published to. Paths given here have already passed
 * assertAllowedPath(); stores never accept a path straight from a request.
 */
export type StoredFile = { content: string; sha: string };
export type FileChange = { path: string; content: string | Uint8Array; expectedSha: string | null };

export interface ContentStore {
  read(path: string): Promise<StoredFile | null>;
  /** Raw bytes of a file (images), or null if it does not exist. */
  readBytes(path: string): Promise<Uint8Array<ArrayBuffer> | null>;
  /** Writes every change in one commit, or none if a file changed since it was read. */
  commit(changes: FileChange[], message: string): Promise<{ commit: string }>;
}

export class ConflictError extends HttpError {
  constructor() {
    super(409, "Le contenu a été modifié entre-temps. Rechargez la page avant de publier.");
  }
}

/** Git blob sha, identical to what GitHub returns, so both stores agree on versions. */
export function gitBlobSha(content: string | Uint8Array) {
  const bytes = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

const API = "https://api.github.com";
const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export class GitHubStore implements ContentStore {
  constructor(
    private readonly target: GithubTarget,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private request(method: string, path: string, body?: unknown, accept = "application/vnd.github+json") {
    return this.fetchImpl(`${API}/repos/${this.target.repo}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.target.token}`,
        accept,
        "x-github-api-version": "2022-11-28",
        "user-agent": "giotti-cms",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  }

  private async api<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await this.request(method, path, body);
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    return { status: res.status, data: data as T };
  }

  private fail(step: string, status: number): never {
    // Real status goes to the logs; the client only ever sees a generic message.
    throw new Error(`GitHub ${step} a répondu ${status}`);
  }

  private setupChecked: Promise<void> | undefined;

  /**
   * GitHub answers 404 for a missing file, but also for a missing branch and for a private repo
   * the token cannot see. On the first 404, tell those apart once, so the logs name the real
   * cause (a wrong GITHUB_REPO, CMS_BRANCH or token) instead of "content not found".
   */
  private checkSetup(): Promise<void> {
    this.setupChecked ??= (async () => {
      const { repo, branch } = this.target;
      const repoRes = await this.request("GET", "");
      if (repoRes.status === 401) throw new Error(`GitHub : GITHUB_TOKEN refusé (expiré ou révoqué)`);
      if (repoRes.status === 404 || repoRes.status === 403) {
        throw new Error(`GitHub : dépôt « ${repo} » inaccessible (${repoRes.status}). Vérifiez GITHUB_REPO, et que GITHUB_TOKEN a accès à ce dépôt (Contents : lecture et écriture).`);
      }
      const branchRes = await this.request("GET", `/branches/${encodePath(branch)}`);
      if (branchRes.status === 404) throw new Error(`GitHub : branche « ${branch} » introuvable dans ${repo}. Vérifiez CMS_BRANCH.`);
    })();
    this.setupChecked.catch(() => (this.setupChecked = undefined));
    return this.setupChecked;
  }

  private async readAt(path: string, ref: string): Promise<StoredFile | null> {
    const { status, data } = await this.api<{ type: string; sha: string; content?: string; encoding?: string }>(
      "GET",
      `/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`,
    );
    if (status === 404) {
      await this.checkSetup();
      return null;
    }
    if (status !== 200 || data.type !== "file") this.fail("contents", status);
    const content = data.encoding === "base64" && data.content ? Buffer.from(data.content, "base64").toString("utf8") : "";
    return { content, sha: data.sha };
  }

  read(path: string) {
    return this.readAt(path, this.target.branch);
  }

  async readBytes(path: string) {
    const ref = encodeURIComponent(this.target.branch);
    const res = await this.request("GET", `/contents/${encodePath(path)}?ref=${ref}`, undefined, "application/vnd.github.raw+json");
    if (res.status === 404) return null;
    if (res.status !== 200) this.fail("contents (raw)", res.status);
    return new Uint8Array(await res.arrayBuffer());
  }

  async commit(changes: FileChange[], message: string) {
    const ref = `heads/${encodePath(this.target.branch)}`;
    const head = await this.api<{ object: { sha: string } }>("GET", `/git/ref/${ref}`);
    if (head.status !== 200) this.fail("ref", head.status);
    const parent = head.data.object.sha;

    // Optimistic concurrency: each file must still be at the version the editor loaded.
    for (const change of changes) {
      const current = await this.readAt(change.path, parent);
      if ((current?.sha ?? null) !== change.expectedSha) throw new ConflictError();
    }

    const commit = await this.api<{ tree: { sha: string } }>("GET", `/git/commits/${parent}`);
    if (commit.status !== 200) this.fail("commit", commit.status);

    const tree = [];
    for (const change of changes) {
      const bytes = typeof change.content === "string" ? Buffer.from(change.content, "utf8") : Buffer.from(change.content);
      const blob = await this.api<{ sha: string }>("POST", "/git/blobs", {
        content: bytes.toString("base64"),
        encoding: "base64",
      });
      if (blob.status !== 201) this.fail("blob", blob.status);
      tree.push({ path: change.path, mode: "100644", type: "blob", sha: blob.data.sha });
    }

    const newTree = await this.api<{ sha: string }>("POST", "/git/trees", { base_tree: commit.data.tree.sha, tree });
    if (newTree.status !== 201) this.fail("tree", newTree.status);

    const created = await this.api<{ sha: string }>("POST", "/git/commits", {
      message,
      tree: newTree.data.sha,
      parents: [parent],
    });
    if (created.status !== 201) this.fail("new commit", created.status);

    // force: false makes GitHub refuse if the branch moved since we read it.
    const updated = await this.api("PATCH", `/git/refs/${ref}`, { sha: created.data.sha, force: false });
    if (updated.status === 422) throw new ConflictError();
    if (updated.status !== 200) this.fail("update ref", updated.status);
    return { commit: created.data.sha };
  }
}

/** Development only: writes to the local working tree instead of GitHub. */
export class LocalStore implements ContentStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private abs(path: string) {
    const abs = resolve(join(this.root, path));
    // Defence in depth on top of assertAllowedPath.
    if (relative(this.root, abs).startsWith("..")) throw new Error("Chemin hors du projet");
    return abs;
  }

  async read(path: string) {
    try {
      const content = await readFile(this.abs(path), "utf8");
      return { content, sha: gitBlobSha(content) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async readBytes(path: string) {
    try {
      return new Uint8Array(await readFile(this.abs(path)));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async commit(changes: FileChange[]) {
    for (const change of changes) {
      const current = await this.read(change.path);
      if ((current?.sha ?? null) !== change.expectedSha) throw new ConflictError();
    }
    for (const change of changes) {
      const abs = this.abs(change.path);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(`${abs}.tmp`, change.content);
      await rename(`${abs}.tmp`, abs);
    }
    return { commit: "local" };
  }
}
