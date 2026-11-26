import { randomBytes } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { openDatabase, setAccount, verifyAccount, defaultDatabasePath } from "./database.mjs";
import { publishChange, renderEditor, renderSchedule } from "./timetable.mjs";
import { manageAdmin, renderAdmin } from "./admin-dashboard.mjs";

import { localDb } from "./local-db.mjs";
import { isPortalPath, portalPage } from "./scheduling-portal.mjs";
const portalTemplate = await readFile(new URL("./views/schedule.html",import.meta.url),"utf8");
const siteRoot = new URL("../", import.meta.url);
const assets = new Set([
    "/Images/Logo.png", "/Images/Logo-Icon.ico", "/CSS-File/site.css",
    "/CSS-File/schedule.css", "/CSS-File/login.css", "/js/theme.js","/js/room-picker.js","/js/entrance-map.js","/js/vendor/leaflet/leaflet.js","/js/vendor/leaflet/leaflet.css","/js/vendor/leaflet/LICENSE",
]);
const publicFiles = new Set([...assets, "/about.html", "/contact.html", "/home.html",
    "/CSS-File/about.css", "/CSS-File/contact.css", "/CSS-File/home.css", "/js/contact.js", "/js/schedule.js"]);
const adminFiles = new Set([...assets, "/CSS-File/admin.css"]);
const schedulePaths = new Set(["/", "/index.html", "/schedule", "/schedule.html"]);
const types = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8",
    js: "text/javascript; charset=utf-8", png: "image/png", ico: "image/x-icon" };

function fail(status, message) {
    throw Object.assign(new Error(message), { status });
}
function redirect(res, location) {
    res.writeHead(303, { Location: location }).end();
}
function html(res, body, status = 200) {
    res.writeHead(status, { "Content-Type": types.html }).end(body);
}
function text(res, status, body) {
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }).end(body);
}

async function loginPage(admin, error = "") {
    const template = await readFile(new URL("login.html", siteRoot), "utf8");
    let page = template.replace("<!-- login-feedback -->", error ? `<p role="alert" class="feedback">${error}</p>` : "");
    if (admin) {
        page = page.replace(/<nav>[\s\S]*?<\/nav>/, "")
            .replace('class="brand" href="/home.html"', 'class="brand" href="/"')
            .replace(/<a class="text-link"[^>]*>[\s\S]*?<\/a>/, "")
            .replace("<h1>Campus login</h1>", "<h1>Admin login</h1>")
            .replace(/<p class="lead">[^<]*<\/p>/, '<p class="lead">Sign in with the administrator account linked to your Tailscale identity.</p>');
    }
    return page;
}

async function readForm(req) {
    if (req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") {
        fail(415, "Submit the form on this site.");
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 65536) fail(413, "The form is too large.");
        chunks.push(chunk);
    }
    return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

async function serveAsset(req, res, path, admin) {
    const file = await open(new URL(path.slice(1), siteRoot));
    try {
        const { size, mtimeNs } = await file.stat({ bigint:true });
        const tag = `"${size.toString(16)}-${mtimeNs.toString(16)}"`;
        const extension = path.split(".").pop();
        const cache = admin ? "private, no-cache" : extension === "html" ? "public, no-cache" : "public, max-age=300";
        const headers = { "Content-Type":types[extension] || "text/plain", "Cache-Control":cache, ETag:"W/"+tag };
        const validators = (req.headers["if-none-match"] || "").split(",");
        if (validators.some(value => value.trim() === "*" || value.trim().replace(/^W\//,"") === tag)) {
            return res.writeHead(304,headers).end();
        }
        const body = req.method === "HEAD" ? undefined : await file.readFile();
        res.writeHead(200,{...headers,"Content-Length":String(body?.length ?? size)}).end(body);
    } finally {
        await file.close();
    }
}

function service({ db, adminOrigin, secureCookies = false, sessionSeconds = 3600, ownsDb = false }) {
    const admin = Boolean(adminOrigin);
    const sessions = new Map();
    const attempts = new Map();
    const cookieName = (secureCookies ? "__Host-" : "") + (admin ? "scl_admin" : "scl_session");
    const flags = "Path=/; HttpOnly; SameSite=Lax" + (secureCookies ? "; Secure" : "");
    const findAccount = db.prepare("SELECT id,login,role,section_id,tailscale_login,password_hash,session_version FROM accounts WHERE id=? AND archived=0");
    const findAdmin = db.prepare("SELECT id FROM accounts WHERE role='admin' AND lower(tailscale_login)=?");
    const cookiePattern = new RegExp(`(?:^|;\\s*)${cookieName}=([a-f0-9]{64})(?:;|$)`);

    async function handle(req, res) {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "same-origin");
        res.setHeader("X-Frame-Options", "DENY");
        const url = new URL(req.url, "http://localhost");
        const path = url.pathname;
    if (!admin && req.method === "GET" && ["/index","/index.html"].includes(path)) return redirect(res,"/home.html"+url.search);
        const identity = String(req.headers["tailscale-user-login"] || "").trim().toLowerCase();
        if (admin) {
            const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
            if (!local || !identity || !findAdmin.get(identity)) return text(res, 403, "An authorized Tailscale connection is required.");
        }

        const token = cookiePattern.exec(req.headers.cookie || "")?.[1];
        function activeSession() {
            const session = sessions.get(token);
            if (!session) return null;
            const account = findAccount.get(session.id);
            if (session.expires <= Date.now() || !account || account.password_hash !== session.passwordHash ||
                account.session_version !== session.version || account.role !== session.role || (admin && account.tailscale_login?.toLowerCase() !== identity)) {
                sessions.delete(token);
                return null;
            }
            const { password_hash, session_version, ...safeAccount } = account;
            return { account: safeAccount, csrf: session.csrf };
        }

        if (req.method === "GET" || req.method === "HEAD") {
            if ((admin ? adminFiles : publicFiles).has(path)) {
                return serveAsset(req,res,path,admin);
            }
            const active = activeSession();
            if (isPortalPath(path,admin)) {
                if (!active) return redirect(res,"/login.html");
                return html(res,await portalPage(portalTemplate,{db:localDb(db),url,user:active.account,csrf:active.csrf,form:null}));
            }
            if (path === "/login.html") {
                if (!active) return html(res, await loginPage(admin));
                if (active.account.role === "teacher") {
                    return html(res, await renderEditor(db, active.account, url.searchParams, active.csrf, { admin: false }));
                }
                return redirect(res, admin ? "/admin" : "/schedule.html");
            }
            if (admin && ["/", "/admin", "/editor"].includes(path)) {
                if (!active) return redirect(res, "/login.html");
                if (path === "/") return redirect(res, "/admin");
                const body = path === "/admin"
                    ? await renderAdmin(db, url.searchParams, active.csrf)
                    : await renderEditor(db, active.account, url.searchParams, active.csrf, { admin: true });
                return html(res, body);
            }
            if (!admin && schedulePaths.has(path)) {
                if (!active || active.account.role === "teacher") return redirect(res, "/login.html");
                if (path !== "/schedule.html") return redirect(res, "/schedule.html" + url.search);
                return html(res, await renderSchedule(db, active.account, url.searchParams, active.csrf));
            }
            return text(res, 404, "Page not found.");
        }

        if (req.method !== "POST" || !isPortalPath(path,admin) && !["/login", "/logout", "/changes", ...(admin ? ["/manage"] : [])].includes(path)) {
            return text(res, 404, "Page not found.");
        }
        const origin = req.headers.origin;
        if (req.headers["sec-fetch-site"] === "cross-site" || (origin &&
            (admin ? origin !== adminOrigin : URL.parse(origin)?.host !== req.headers.host))) {
            return text(res, 403, "Please use the form on this site.");
        }
        if (path === "/logout") {
            const active = activeSession();
            if (active) {
                const form = await readForm(req);
                if (form.get("csrf") !== active.csrf) return text(res,403,"Reopen the form.");
            }
            sessions.delete(token);
            res.setHeader("Set-Cookie", `${cookieName}=; Max-Age=0; ${flags}`);
            return redirect(res, "/login.html");
        }

        const form = await readForm(req);
        if (path === "/login") {
            const login = (form.get("studentId") || "").trim();
            const key = admin ? identity : JSON.stringify([req.socket.remoteAddress, login.slice(0, 100).toUpperCase()]);
            const attempt = attempts.get(key);
            if (attempt?.expires > Date.now() && attempt.count >= 10) {
                res.setHeader("Retry-After", Math.ceil((attempt.expires - Date.now()) / 1000));
                return html(res, await loginPage(admin, "Too many attempts. Please try again in a few minutes."), 429);
            }
            const account = verifyAccount(db, login, form.get("password") || "");
            if (!account || (admin ? account.role !== "admin" || account.tailscale_login?.toLowerCase() !== identity : account.role === "admin")) {
                const current = attempts.get(key);
                if (current?.expires > Date.now()) current.count++;
                else attempts.set(key, { count: 1, expires: Date.now() + 300000 });
                return html(res, await loginPage(admin, "The account ID or password is incorrect. Please try again."), 401);
            }
            attempts.delete(key);
            sessions.delete(token);
            const next = randomBytes(32).toString("hex");
            sessions.set(next, { version:findAccount.get(account.id).session_version, id: account.id, role: account.role, passwordHash: findAccount.get(account.id).password_hash,
                csrf: randomBytes(24).toString("hex"), expires: Date.now() + sessionSeconds * 1000 });
            res.setHeader("Set-Cookie", `${cookieName}=${next}; Max-Age=${sessionSeconds}; ${flags}`);
            return redirect(res, admin ? "/admin" : account.role === "teacher" ? "/login.html" : "/schedule.html");
        }

        const active = activeSession();
        if (!active) return redirect(res, "/login.html");
        if (isPortalPath(path,admin)) {
            if (form.get("csrf") !== active.csrf) return text(res,403,"Reopen the form.");
            const result = await portalPage(portalTemplate,{db:localDb(db),url,user:active.account,csrf:active.csrf,form});
            return result.redirect ? redirect(res,result.redirect) : html(res,result);
        }
        if (active.account.role === "student" || form.get("csrf") !== active.csrf) {
            return text(res, 403, "You do not have permission to save this change.");
        }
        if (path === "/manage") {
            const result = await manageAdmin(db, form, active.csrf, active.account);
            return result.html ? html(res, result.html) : redirect(res, result.location);
        }
        const query = new URLSearchParams({ meeting_id: form.get("meeting_id") || "", original_date: form.get("original_date") || "" });
        try {
            const preview = await publishChange(db, active.account, form);
            if (preview) return html(res, preview);
            if (form.get("scope")==="recurring") return redirect(res, "/login.html?saved=1");
        } catch (error) {
            if (error.status !== 409 || form.get("scope")==="recurring") throw error;
            return html(res, await renderEditor(db, active.account, error.query || query, active.csrf,
                { admin, message: error.message }), 409);
        }
        query.set("saved", "1");
        return redirect(res, (admin ? "/editor?" : "/login.html?") + query.toString());
    }

    const server = createServer((req, res) => {
        handle(req, res).catch(error => {
            if (res.headersSent || res.destroyed) return;
            const allowed = [400, 403, 404, 409, 413, 415, 422].includes(error.status);
            if (!allowed) console.error("SCL request failed:", error.name, error.code || "");
            text(res, allowed ? error.status : 500, allowed ? error.message : "Unable to complete this request.");
        });
    });
    const cleanup = setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of sessions) if (entry.expires <= now) sessions.delete(key);
        for (const [key, entry] of attempts) if (entry.expires <= now) attempts.delete(key);
    }, 60000).unref();
    server.on("close", () => {
        clearInterval(cleanup);
        if (ownsDb) db.close();
    });
    return server;
}

export function createSite(options = {}) {
    if (options.db) return service({ ...options, adminOrigin: null });
    // Preserve the isolated, configured student account for programmatic callers.
    const { studentId, password } = options;
    if (!studentId || !password) throw new Error("Provide a database or configured student credentials.");
    const db = openDatabase(":memory:");
    setAccount(db, { login: studentId, password, role: "student", sectionId: 1 });
    return service({ ...options, db, ownsDb: true, adminOrigin: null });
}

export function createAdminSite({ db, adminOrigin, sessionSeconds }) {
    const origin = URL.parse(adminOrigin);
    if (!origin || origin.protocol !== "https:" || origin.origin !== adminOrigin || !origin.hostname.endsWith(".ts.net")) {
        throw new Error("Set SCL_ADMIN_ORIGIN to the exact HTTPS origin shown by private Tailscale Serve.");
    }
    return service({ db, adminOrigin, sessionSeconds, secureCookies: true });
}

if (import.meta.main) {
    const admin = process.argv[2] === "admin";
    const db = openDatabase(process.env.SCL_DB_PATH || defaultDatabasePath);
    const production = process.env.NODE_ENV === "production";
    if (!admin && !db.prepare("SELECT id FROM accounts WHERE role='student' LIMIT 1").get()) {
        const login = process.env.SCL_STUDENT_ID || "SCL-DEMO";
        if (production && !process.env.SCL_PASSWORD) throw new Error("Set SCL_PASSWORD for initial student setup.");
        const password = process.env.SCL_PASSWORD || randomBytes(18).toString("base64url");
        setAccount(db, { login, password, role: "student", sectionId: 1 });
        console.log("Created student account:", login);
        if (!process.env.SCL_PASSWORD) console.log("Initial local password (save it):", password);
    }
    const server = admin
        ? createAdminSite({ db, adminOrigin: process.env.SCL_ADMIN_ORIGIN })
        : createSite({ db, secureCookies: production });
    const port = Number(admin ? process.env.SCL_ADMIN_PORT || 3001 : process.env.PORT || 3000);
    server.listen(port, "127.0.0.1", () => console.log(`SCL ${admin ? "admin" : "campus"} listening at http://127.0.0.1:${server.address().port}`));
}
