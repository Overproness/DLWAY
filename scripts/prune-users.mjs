// Installation-operator tool: lists the accounts in the database, lets you tick the ones to KEEP, and deletes all the others.
//
//   node scripts/prune-users.mjs             pick, confirm, delete
//   node scripts/prune-users.mjs --dry-run   pick and show what would go; nothing is deleted
//
// MONGODB_URI is read from this app's .env files (.env.local, .env, ...), whichever folder you run it from. Each account is removed the
// way Settings > Delete account removes it (lib/account/deleteAccount.ts): sessions, password resets, saved database connections and
// keys, AI settings, approvals and usage, its analytics records, then the account record itself; for a Google account, also its Firebase
// sign-in record. Accounts that own an AI organisation or have a running subscription are skipped, as the app would refuse them too.
// Accounts named in DLWAY_ADMIN_ACCOUNTS start out ticked.
import path from "node:path";
import readline from "node:readline";
import mongoose from "mongoose";
import nextEnv from "@next/env";

const appRoot = path.resolve(import.meta.dirname, "..");
const dryRun = process.argv.includes("--dry-run");
const tty = !!(process.stdin.isTTY && process.stdout.isTTY);
const color = (code) => (text) => (process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text);
const [red, green, yellow, dim, bold] = [color(31), color(32), color(33), color(2), color(1)];
const RUNNING_SUBSCRIPTION = new Set(["active", "past_due", "incomplete"]);

// Never print a driver error as is: it can contain the connection string, password included.
const safeMessage = (error) => String(error?.message ?? error).replace(/mongodb(\+srv)?:\/\/\S+/gi, "[database connection]");

// One line reader for the whole run. Lines are queued, so input that arrives before the next question (pasted, piped) is not lost.
let rl = null, inputClosed = false;
const pendingLines = [], waiting = [];
const ask = (question) => {
  if (!rl) {
    rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.on("line", (line) => (waiting.length ? waiting.shift()(line) : pendingLines.push(line)));
    rl.on("close", () => { inputClosed = true; while (waiting.length) waiting.shift()(""); });
    rl.on("SIGINT", () => { console.log("\nCancelled. Nothing was deleted."); process.exit(130); });
  }
  rl.setPrompt(question);
  rl.prompt();
  if (pendingLines.length) return Promise.resolve(pendingLines.shift());
  return inputClosed ? Promise.resolve("") : new Promise((resolve) => waiting.push(resolve));
};
const stopAsking = () => { rl?.close(); rl = null; };

const pad = (text, width) => (text.length > width ? text.slice(0, Math.max(0, width - 1)) + "…" : text.padEnd(width));
const when = (date) => {
  if (!date) return "-";
  const d = new Date(date), two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

function describe(users) {
  const emailWidth = Math.min(40, Math.max(5, ...users.map((u) => u.email.length)));
  const nameWidth = Math.min(24, Math.max(4, ...users.map((u) => u.name.length)));
  const providerWidth = Math.max(8, ...users.map((u) => u.provider.length));
  const header = `${pad("email", emailWidth)}  ${pad("name", nameWidth)}  ${pad("sign-in", providerWidth)}  created`;
  const row = (u) => {
    const tags = [u.admin && "admin", u.blocked].filter(Boolean).join(", ");
    return `${pad(u.email, emailWidth)}  ${pad(u.name, nameWidth)}  ${pad(u.provider, providerWidth)}  ${when(u.createdAt)}${tags ? `  (${tags})` : ""}`;
  };
  return { header, row };
}

/** Arrow-key checklist. Resolves with the set of kept indexes, or null when cancelled. */
function pickWithKeys(users, keep) {
  const out = process.stdout;
  const { header, row } = describe(users);
  let cursor = 0, top = 0, done = false;

  const render = () => {
    if (done) return;
    const rows = out.rows || 24, cols = out.columns || 100;
    const fit = (text) => (text.length >= cols ? text.slice(0, cols - 1) : text);
    const head = [
      bold(fit(`Tick the accounts to KEEP. Everything unticked will be deleted.${dryRun ? "  [dry run]" : ""}`)),
      dim(fit("up/down move · space tick · a tick all · n untick all · enter done · q cancel")),
      "",
      dim(fit(`      ${header}`)),
    ];
    const foot = [`${green(`keep ${keep.size}`)} · ${red(`delete ${users.length - keep.size}`)} · ${users.length} accounts`];
    const height = Math.max(3, rows - head.length - foot.length - 2); // 2: the "more above/below" lines
    if (cursor < top) top = cursor;
    if (cursor >= top + height) top = cursor - height + 1;
    const body = users.slice(top, top + height).map((u, i) => {
      const index = top + i, kept = keep.has(index);
      const line = fit(`${index === cursor ? ">" : " "} [${kept ? "x" : " "}] ${row(u)}`);
      const painted = kept ? green(line) : line;
      return index === cursor ? `\x1b[7m${painted}\x1b[0m` : painted;
    });
    const above = top > 0 ? dim(`  ... ${top} more above`) : "";
    const below = top + height < users.length ? dim(`  ... ${users.length - top - height} more below`) : "";
    out.write(`\x1b[H\x1b[2J${[...head, above, ...body, below, ...foot].join("\n")}`);
  };

  return new Promise((resolve) => {
    const finish = (result) => {
      done = true;
      process.stdin.off("keypress", onKey);
      out.off("resize", render);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      out.write("\x1b[?25h\x1b[?1049l"); // show the cursor, leave the alternate screen
      resolve(result);
    };
    const onKey = (text, key = {}) => {
      const n = users.length;
      if ((key.ctrl && key.name === "c") || key.name === "q" || key.name === "escape") return finish(null);
      if (key.name === "return" || key.name === "enter") return finish(keep);
      if (key.name === "up" || key.name === "k") cursor = (cursor - 1 + n) % n;
      else if (key.name === "down" || key.name === "j") cursor = (cursor + 1) % n;
      else if (key.name === "pageup") cursor = Math.max(0, cursor - 10);
      else if (key.name === "pagedown") cursor = Math.min(n - 1, cursor + 10);
      else if (key.name === "home") cursor = 0;
      else if (key.name === "end") cursor = n - 1;
      else if (key.name === "space") keep.has(cursor) ? keep.delete(cursor) : keep.add(cursor);
      else if (text === "a") users.forEach((_, i) => keep.add(i));
      else if (text === "n") keep.clear();
      render();
    };
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("keypress", onKey);
    out.on("resize", render);
    out.write("\x1b[?1049h\x1b[?25l"); // alternate screen, hide the cursor
    render();
  });
}

/** Without a terminal that supports key presses (e.g. Git Bash's mintty, or piped input): numbered list, type the numbers to keep. */
async function pickWithNumbers(users, keep) {
  const { header, row } = describe(users);
  const width = String(users.length).length;
  console.log(dim(`${" ".repeat(width + 2)}${header}`));
  users.forEach((u, i) => console.log(`${String(i + 1).padStart(width)}. ${row(u)}`));
  const defaults = [...keep].map((i) => i + 1).join(",");
  console.log(`\nType the numbers of the accounts to KEEP, e.g. 1,3,5-7. Everything else will be deleted.`);
  console.log(dim(`Enter alone keeps ${defaults ? `${defaults} (the admin accounts)` : "none"}; "none" keeps none; "q" cancels.`));
  for (;;) {
    const answer = (await ask("Keep: ")).trim().toLowerCase();
    if (answer === "q") return null;
    if (answer === "") return keep;
    if (answer === "none") return new Set();
    const chosen = new Set();
    let bad = null;
    for (const part of answer.split(/[\s,]+/).filter(Boolean)) {
      const m = part.match(/^(\d+)(?:-(\d+))?$/);
      const from = m ? Number(m[1]) : NaN, to = m?.[2] ? Number(m[2]) : from;
      if (!m || from < 1 || to > users.length || from > to) { bad = part; break; }
      for (let k = from; k <= to; k++) chosen.add(k - 1);
    }
    if (!bad) return chosen;
    console.log(red(`"${bad}" is not a number or range between 1 and ${users.length}. Try again.`));
  }
}

async function main() {
  nextEnv.loadEnvConfig(appRoot);
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) throw new Error(`MONGODB_URI is not set in ${appRoot}/.env.local (or .env).`);
  if (!process.features?.typescript) {
    throw new Error("This script loads the app's TypeScript models: run it with Node 22.18 or newer (or add --experimental-strip-types).");
  }

  const { User, RefreshToken, PasswordResetToken, DatabaseConnection, DatabaseWriteLog, ExternalServiceCredential } = await import("../lib/models.ts");
  const { AiPreference, AiMembership, AiExecutionGrant, AiDailyUsage, AiUsageReservation } = await import("../lib/ai/server-models.ts");
  const { deleteAccountData } = await import("../lib/account/deleteAccount.ts");
  const { parseExclusions, isExcludedAccount } = await import("../lib/analytics/exclusion.ts");

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
  console.log(`Database ${bold(mongoose.connection.name)} on ${bold(mongoose.connection.host)}\n`);

  // As the admin panel reads the list: one account per entry, never a whole domain.
  const admins = parseExclusions(process.env.DLWAY_ADMIN_ACCOUNTS).filter((e) => !e.startsWith("@") && !e.startsWith("*@"));
  const owners = new Set((await AiMembership.find({ role: "owner" }).select({ userId: 1 }).lean()).map((m) => m.userId));
  const users = (await User.find({})
    .select({ userId: 1, name: 1, email: 1, provider: 1, providerId: 1, createdAt: 1, subscriptionStatus: 1 })
    .sort({ createdAt: 1 })
    .lean()).map((u) => ({
    ...u,
    name: String(u.name ?? ""),
    email: String(u.email ?? ""),
    provider: String(u.provider ?? "email"),
    admin: isExcludedAccount({ userId: u.userId, email: u.email }, admins),
    blocked: owners.has(u.userId) ? "owns an organisation"
      : RUNNING_SUBSCRIPTION.has(u.subscriptionStatus) ? `subscription ${u.subscriptionStatus}` : null,
  }));
  if (users.length === 0) { console.log("There are no accounts in this database."); return; }

  const preset = new Set(users.flatMap((u, i) => (u.admin ? [i] : [])));
  const keep = tty ? await pickWithKeys(users, preset) : await pickWithNumbers(users, preset);
  if (!keep) { console.log("Cancelled. Nothing was deleted."); return; }

  const doomed = users.filter((_, i) => !keep.has(i));
  const skipped = doomed.filter((u) => u.blocked);
  const targets = doomed.filter((u) => !u.blocked);
  console.log(`Keeping ${keep.size} of ${users.length} accounts.`);
  if (skipped.length) {
    console.log(yellow(`\nThese will be skipped (the app would refuse to delete them too):`));
    skipped.forEach((u) => console.log(yellow(`  ${u.email}  (${u.blocked})`)));
  }
  if (targets.length === 0) { console.log("\nNothing to delete."); return; }
  console.log(red(bold(`\nTo delete (${targets.length}):`)));
  targets.forEach((u) => console.log(red(`  ${u.email}  ${dim(`${u.name} · ${u.provider} · created ${when(u.createdAt)}`)}`)));
  if (keep.size === 0) console.log(red(bold("\nYou are keeping NO accounts: every account in this database will be deleted.")));
  if (targets.some((u) => u.admin)) console.log(yellow("\nThis includes admin accounts from DLWAY_ADMIN_ACCOUNTS."));
  if (dryRun) { console.log("\nDry run: nothing was deleted."); return; }

  const typed = (await ask(`\nType ${bold("delete")} to delete these ${targets.length} accounts for good, anything else cancels: `)).trim().toLowerCase();
  stopAsking(); // from here Ctrl+C stops the run; each account's own record goes last, so a stopped account can be deleted next time
  if (typed !== "delete") { console.log("Cancelled. Nothing was deleted."); return; }

  // The same stores lib/account/deleteAccount.ts uses in the app, opened from here.
  const { analyticsSecret, analyticsKey } = await import("../lib/analytics/keys.ts");
  const secret = analyticsSecret();
  let analyticsStores = null;
  if (secret) {
    const { analyticsModels } = await import("../lib/analytics/models.ts");
    try {
      const { AccountDay, Signup } = await analyticsModels();
      analyticsStores = { accountDays: AccountDay, signups: Signup };
    } catch {
      // Unreachable: each account keeps its record (deleteAccountData stops before it), so you can run this again.
      const unreachable = { deleteMany: () => Promise.reject(new Error("The analytics database could not be reached.")) };
      analyticsStores = { accountDays: unreachable, signups: unreachable };
    }
  }
  let firebase = null;
  const firebaseFor = async () => {
    if (firebase === null) {
      const { firebaseAdminConfigured, firebaseAdminAuth } = await import("../lib/firebase-admin.ts");
      firebase = firebaseAdminConfigured() ? firebaseAdminAuth() : false;
    }
    return firebase;
  };

  console.log("");
  let failures = 0;
  for (const u of targets) {
    const stores = {
      users: User,
      refreshTokens: RefreshToken,
      passwordResetTokens: PasswordResetToken,
      databaseConnections: DatabaseConnection,
      databaseWriteLogs: DatabaseWriteLog,
      externalCredentials: ExternalServiceCredential,
      aiPreferences: AiPreference,
      aiMemberships: AiMembership,
      aiApprovals: AiExecutionGrant,
      aiDailyUsage: AiDailyUsage,
      aiReservations: AiUsageReservation,
      analytics: analyticsStores && secret ? { accountKey: analyticsKey(secret, "account", u.userId), ...analyticsStores } : null,
    };
    const { deleted, failed } = await deleteAccountData(u.userId, stores);
    if (failed.length) {
      failures++;
      console.log(red(`  kept     ${u.email}  could not remove: ${failed.join(", ")}. Run the script again to retry.`));
      continue;
    }
    const extras = Object.entries(deleted).filter(([name, count]) => name !== "account" && count > 0).map(([name, count]) => `${name} ${count}`);
    let note = extras.length ? `  ${dim(`(${extras.join(", ")})`)}` : "";
    if (u.provider === "google" && u.providerId) {
      try {
        const auth = await firebaseFor();
        if (auth) await auth.deleteUser(u.providerId);
        else note += yellow("  Firebase is not configured: its Google sign-in record was left in Firebase.");
      } catch (error) {
        if (error?.code !== "auth/user-not-found") note += yellow(`  Firebase sign-in record not removed: ${safeMessage(error)}`);
      }
    }
    console.log(`  ${green("deleted")}  ${u.email}${note}`);
  }
  console.log(`\nDeleted ${targets.length - failures} of ${targets.length} accounts.${skipped.length ? ` Skipped ${skipped.length}.` : ""}`);
  if (failures) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(red(safeMessage(error)));
  process.exitCode = 1;
} finally {
  stopAsking();
  await mongoose.disconnect().catch(() => {});
  if (global._analyticsConnection) await global._analyticsConnection.then((c) => c.close(), () => {});
}
