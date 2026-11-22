import { createAdminWorker } from "./admin-router.mjs";
import { authorizeAdmin, staffPage, staffAction } from "./admin-access.mjs";
import { accountsPage, accountsAction } from "./admin-accounts.mjs";
import { schedulesPage, schedulesAction } from "./admin-schedules.mjs";

export default createAdminWorker(authorizeAdmin,{
    "/accounts":[accountsPage,accountsAction],
    "/schedules":[schedulesPage,schedulesAction],
    "/staff":[staffPage,staffAction],
});
