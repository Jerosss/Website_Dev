import { layout, fail } from "./timetable-view.mjs";
import { handleEnrollment } from "./section-enrollment.mjs";
import { handleMakeup, handleSemesterAdmin } from "./semester-admin.mjs";
import { handleSupport, historyList } from "./schedule-support.mjs";

const pages = {
    "/portal/enrollment": ["Section and class rosters",handleEnrollment,["teacher"]],
    "/portal/support": ["Updates and timetable reports",handleSupport,["student","teacher"]],
    "/makeups": ["Makeup sessions",handleMakeup,["teacher"]],
    "/admin/semester-settings": ["Semester timetables",semesterSettings,["admin"]]
};

export async function semesterSettings(context) {
    return await handleSemesterAdmin(context) + await historyList(context.db);
}

export function isPortalPath(path, admin) {
    return Object.hasOwn(pages,path) && (path.startsWith("/admin/") === admin);
}

export async function portalPage(template,context) {
    const [title,handler,roles] = pages[context.url.pathname];
    if (!roles.includes(context.user.role)) fail(403,"You do not have access to this page.");
    const content = await handler(context);
    return layout(template,{title,content,csrf:context.csrf,admin:context.user.role==="admin",
        student:context.user.role==="student"});
}
