import { roomAdmin } from "./room-admin.mjs";
import { layout, fail } from "./timetable-view.mjs";
import { handleEnrollment } from "./section-enrollment.mjs";
import { handleMakeup, handleSemesterAdmin } from "./semester-admin.mjs";
import { handleSupport, historyList } from "./schedule-support.mjs";

const pages = {
    "/admin/rooms": ["Campus rooms",roomAdmin,["admin"]],
    "/portal/enrollment": ["Section and class rosters",handleEnrollment,["teacher"]],
    "/portal/support": ["Updates and timetable reports",handleSupport,["student","teacher"]],
    "/makeups": ["Makeup sessions",handleMakeup,["teacher"]],
    "/admin/semester-settings": ["Semester timetables",semesterSettings,["admin"]]
};

export async function semesterSettings(context) {
    return await handleSemesterAdmin(context) + await historyList(context.db,null,context.url);
}

function portalPathname(pathname) {
    return pathname.replace(/\/+$/, "");
}

export function isPortalPath(path, admin) {
    const key = portalPathname(path);
    return Object.hasOwn(pages,key) && (key.startsWith("/admin/") === admin);
}

export async function portalPage(template,context) {
    context.url.pathname = portalPathname(context.url.pathname);
    const [title,handler,roles] = pages[context.url.pathname];
    if (!roles.includes(context.user.role)) fail(403,"You do not have access to this page.");
    const content = await handler(context);
    if (content.redirect) return content;
    return layout(template,{title,content,csrf:context.csrf,admin:context.user.role==="admin",
        student:context.user.role==="student",currentPath:context.url.pathname});
}
