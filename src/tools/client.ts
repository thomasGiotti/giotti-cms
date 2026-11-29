/**
 * Browser side of an admin tool: publishes changed data files as one commit through the CMS
 * (same validation, structure rules and GitHub commit as the editor). `sha` is the version the
 * tool loaded: if the file changed since, the CMS refuses (409) instead of overwriting.
 */
export type PublishDoc = { id: string; sha: string; content: unknown };
export type PublishResult =
  | { ok: true; docs: Record<string, { content: unknown; sha: string }> }
  | { ok: false; status: number; error: string; details?: { path: string; message: string }[] };

export async function publishTool(csrf: string, docs: PublishDoc[]): Promise<PublishResult> {
  const form = new FormData();
  form.set("docs", JSON.stringify(docs.map((d) => ({ doc: `data:${d.id}`, sha: d.sha, content: d.content }))));
  let res: Response;
  try {
    res = await fetch("/api/cms/publish", { method: "POST", headers: { "x-csrf-token": csrf }, body: form });
  } catch {
    return { ok: false, status: 0, error: "Réseau indisponible : réessayez, vos modifications sont conservées." };
  }
  const body = await res.json().catch(() => ({}));
  if (res.ok) {
    const docs = Object.fromEntries(Object.entries((body.docs ?? {}) as Record<string, { content: unknown; sha: string }>).map(([key, doc]) => [key.replace(/^data:/, ""), doc]));
    return { ok: true, docs };
  }
  if (res.status === 401) return { ok: false, status: 401, error: "Session expirée : reconnectez-vous dans un autre onglet, puis publiez à nouveau." };
  return { ok: false, status: res.status, error: body.error ?? "La publication a échoué.", details: body.details };
}
