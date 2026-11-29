#!/usr/bin/env node
// Generates ADMIN_PASSWORD_HASH. Usage: npm run cms:hash   (or: echo "pass" | npm run cms:hash)
// Needs Node >= 22.18 (native TypeScript type stripping) to import the shared hashing code.
import { createInterface } from "node:readline";
import { hashPassword } from "../src/auth/password.ts";

const MIN_LENGTH = 12;

function ask(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    // Hide the typed password.
    rl._writeToOutput = (text) => {
      if (text.includes(question)) process.stdout.write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      if (process.stdin.isTTY) process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const password = await ask("Mot de passe admin : ");
if (process.stdin.isTTY && (await ask("Confirmez : ")) !== password) {
  console.error("Les mots de passe ne correspondent pas.");
  process.exit(1);
}
if (password.length < MIN_LENGTH) {
  console.error(`Choisissez au moins ${MIN_LENGTH} caractères.`);
  process.exit(1);
}

console.log(`\nADMIN_PASSWORD_HASH=${await hashPassword(password)}`);
console.log("Collez cette ligne dans les variables d'environnement (Vercel ou .env), jamais dans le repo.");
