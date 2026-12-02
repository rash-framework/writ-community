// Manage built-in accounts: node src/auth/users.ts add <email or username> [name]   create, or update an existing one (password on stdin)
//                           node src/auth/users.ts passwd <email or username>        change only the password (on stdin)
//                           node src/auth/users.ts remove <email>
import { addUser, normEmail } from "./login.ts";
import { store, ownerOf } from "../papers.ts";

const fail = (msg: string) => { console.error(msg); process.exit(1); };
async function password() {
  const typed = process.stdin.isTTY;
  if (typed) process.stderr.write("Password (8+ characters), then Enter: ");
  let p = ""; // read as a stream: a sync read of a terminal fails with EAGAIN under `docker compose exec`
  for await (const chunk of process.stdin) { p += chunk; if (typed && p.includes("\n")) break; } // typed: Enter ends it; piped: read to the end
  return typed ? p.split(/\r?\n/)[0] : p.replace(/\r?\n$/, "");
}
const save = (email: string, pw: string, name = "") => { try { addUser(email, pw, name); } catch (e) { fail(e instanceof Error ? e.message : String(e)); } };

const [cmd, email, ...name] = process.argv.slice(2);
if (cmd === "add" && email) {
  save(email, await password(), name.join(" "));
  console.log(`Saved ${normEmail(email)}`);
} else if (cmd === "passwd" && email) {
  if (!store.account(normEmail(email))) fail(`No account ${normEmail(email)}: create it with add`);
  save(email, await password());
  console.log(`Password changed for ${normEmail(email)}: their sessions are signed out`);
} else if (cmd === "remove" && email) {
  if (!store.account(normEmail(email))) fail(`No account ${normEmail(email)}`);
  store.removeAccount(normEmail(email), ownerOf(normEmail(email)));
  console.log(`Removed ${normEmail(email)}: sessions ended, keys revoked, papers kept`);
} else {
  fail("Usage: node src/auth/users.ts add <email or username> [name]   (password on stdin)\n       node src/auth/users.ts passwd <email or username>      (password on stdin)\n       node src/auth/users.ts remove <email>");
}
