// Manage built-in accounts: node src/auth/users.ts add <email or username> [name]   (password read from stdin)
//                           node src/auth/users.ts remove <email>
import { readFileSync } from "node:fs";
import { addUser, normEmail } from "./login.ts";
import { store, ownerOf } from "../papers.ts";

const [cmd, email, ...name] = process.argv.slice(2);
if (cmd === "add" && email) {
  if (process.stdin.isTTY) process.stderr.write("Password (then Enter, Ctrl-D): ");
  addUser(email, readFileSync(0, "utf8").replace(/\r?\n$/, ""), name.join(" "));
  console.log(`Saved ${normEmail(email)}`);
} else if (cmd === "remove" && email) {
  store.removeAccount(normEmail(email), ownerOf(normEmail(email)));
  console.log(`Removed ${normEmail(email)}: sessions ended, keys revoked, papers kept`);
} else {
  console.error("Usage: node src/auth/users.ts add <email or username> [name]   (password on stdin)\n       node src/auth/users.ts remove <email>");
  process.exit(1);
}
