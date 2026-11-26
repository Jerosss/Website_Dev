import { roomAdmin } from "../server/room-admin.mjs";
import { createAdminWorker } from "./admin-router.mjs";
import { authorizeAdmin, staffPage, staffAction } from "./admin-access.mjs";
import { accountsPage, accountsAction } from "./admin-accounts.mjs";
import { schedulesPage, schedulesAction } from "./admin-schedules.mjs";
import { conflictsPage, conflictsAction } from "./admin-conflicts.mjs";

import { semesterSettings } from "../server/scheduling-portal.mjs";
const path = "/admin/semester-settings";
const semester = (db,user,query,form=null) => semesterSettings({db,user,csrf:user.csrf,url:new URL(path+"?"+query,"https://admin.invalid"),form});
export default createAdminWorker(authorizeAdmin,{
    "/admin/rooms":[(db,user)=>roomAdmin({db,user,csrf:user.csrf}),(db,user,form)=>roomAdmin({db,user,csrf:user.csrf,form})],
    "/accounts":[accountsPage,accountsAction],
    "/schedules":[schedulesPage,schedulesAction],
    "/conflicts":[conflictsPage,conflictsAction],
    [path]:[(db,user,query)=>semester(db,user,query),(db,user,form)=>semester(db,user,"",form)],
    "/staff":[staffPage,staffAction],
});
