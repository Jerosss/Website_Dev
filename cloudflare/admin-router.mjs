import { esc } from "../server/timetable-view.mjs";

const headers = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};
const staticPaths = new Set(["/CSS-File/site.css", "/CSS-File/admin.css", "/CSS-File/schedule.css", "/Images/Logo.png", "/Images/Logo-Icon.ico"]);
const labels = {"/accounts":"Accounts", "/admin/semester-settings":"Semester timetables", "/schedules":"Schedules", "/staff":"Administrators"};

function page(path, content, actor) {
    const links = Object.entries(labels).filter(([route]) => route !== "/staff" || actor.role === "owner")
        .map(([route,label]) => '<a href="'+route+'"'+(route === path ? ' aria-current="page"' : '')+'>'+label+'</a>').join(" ");
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+labels[path]+' | SCL Administration</title>'+
        '<link rel="icon" href="/Images/Logo-Icon.ico"><link rel="stylesheet" href="/CSS-File/site.css"><link rel="stylesheet" href="/CSS-File/schedule.css"><link rel="stylesheet" href="/CSS-File/admin.css"></head>'+
        '<body class="admin"><a class="skip-link" href="#main">Skip to content</a><header><div class="wrap header-row"><a class="brand" href="/"><img src="/Images/Logo.png" width="48" height="48" alt="">Schedule Class Location - AE</a>'+
        '<a href="/cdn-cgi/access/logout">Sign out</a></div></header><main id="main" class="wrap"><p class="context">Administration · '+esc(actor.email)+'</p><h1>'+labels[path]+'</h1><nav class="tabs">'+links+'</nav>'+content+'</main></body></html>';
}

export function createAdminWorker(authorize, routes) {
    const reply = (text, status, extra = {}) => new Response(text, {status, headers:{...headers,...extra}});
    return {async fetch(req, env) {
        try {
            const actor = await authorize(req, env);
            const url = new URL(req.url);
            if (req.method === "GET" && staticPaths.has(url.pathname)) return env.ASSETS.fetch(req);
            if (req.method === "GET" && url.pathname === "/") return reply(null,303,{Location:"/schedules"});
            const path = url.pathname;
            if (!Object.hasOwn(routes,path)) return reply("Page unavailable.",404);
            if (path === "/staff" && actor.role !== "owner") return reply("Owner access required.",403);
            const [read, write] = routes[path];
            let content;
            if (req.method === "GET") content = await read(env.DB,actor,url.searchParams);
            else if (req.method === "POST") {
                if (req.headers.get("Origin") !== url.origin) return reply("Please submit the form on this site.",403);
                if (req.headers.get("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded") return reply("Unsupported form.",415);
                const form = new URLSearchParams(await req.text());
                if (!actor.csrf || form.get("csrf") !== actor.csrf) return reply("Reopen the form and try again.",403);
                content = await write(env.DB,actor,form);
                if (!content) return reply(null,303,{Location:path});
                if (content.redirect) return reply(null,303,{Location:content.redirect});
            } else return reply("Method unavailable.",405,{Allow:"GET, POST"});
            return reply(page(path,content,actor),200,{"Content-Type":"text/html; charset=utf-8"});
        } catch (error) {
            if (String(error.message).includes("admin_write_authorized")) return reply("Access revoked.",403);
            const status = [400,401,403,404,409,422,503].includes(error.status) ? error.status : 500;
            if (status === 500) console.error("Admin request failed",error.name);
            return reply(status === 500 ? "Administration unavailable." : error.message,status);
        }
    }};
}
