import { openDatabase, setAccount } from "./database.mjs";
import { checkLocalTeacherAssignment } from "./teacher-assignment.mjs";

const usage = [
    "node server/manage-database.mjs init",
    "node server/manage-database.mjs account <student|teacher|admin> <login> [--section ID | --tailscale-login LOGIN]",
    "node server/manage-database.mjs assign <teacher-login> <offering-id>",
    "Set SCL_SETUP_PASSWORD before creating or resetting an account.",
].join("\n");

function positiveId(value) {
    const id = Number(value);
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(id)) throw new Error("Provide a positive numeric ID.");
    return id;
}

function run([command, ...args]) {
    if (!["init", "account", "assign"].includes(command)) throw new Error(usage);
    const db = openDatabase();
    try {
        if (command === "init") {
            if (args.length) throw new Error(usage);
            console.log("Initialized the SCL database.");
        } else if (command === "account") {
            const [role, login, flag, value] = args;
            if (args.length !== 2 && (args.length !== 4 || !["--section", "--tailscale-login"].includes(flag))) {
                throw new Error(usage);
            }
            if (!process.env.SCL_SETUP_PASSWORD) throw new Error("Set SCL_SETUP_PASSWORD before provisioning an account.");
            const account = setAccount(db, {
                login, role, password: process.env.SCL_SETUP_PASSWORD,
                sectionId: flag === "--section" ? positiveId(value) : undefined,
                tailscaleLogin: flag === "--tailscale-login" ? value : undefined,
            });
            console.log("Saved " + account.role + " account " + account.login + ".");
        } else {
            if (args.length !== 2) throw new Error(usage);
            const offeringId = positiveId(args[1]);
            db.exec("BEGIN IMMEDIATE");
            const teacher = db.prepare("SELECT id FROM accounts WHERE role='teacher' AND archived=0 AND login=?").get(args[0].trim());
            if (!teacher) throw new Error("Teacher account not found.");
            checkLocalTeacherAssignment(db,offeringId,teacher.id);
            db.prepare("INSERT INTO teaching_assignments(teacher_id, offering_id) VALUES (?, ?) ON CONFLICT DO NOTHING")
                .run(teacher.id, offeringId);
            db.exec("COMMIT");
            console.log("Assigned the teacher to offering " + offeringId + ".");
        }
    } finally {
        db.close();
    }
}

if (import.meta.main) {
    try { run(process.argv.slice(2)); }
    catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
