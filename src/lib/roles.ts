import type { Role } from "./types";

/** Office logins (they use the full software). Karigars and customers have their own phone portals. */
export const isStaff = (r?: Role) => r === "OWNER" || r === "MANAGER" || r === "STAFF";

/** Where each kind of login lands after signing in. */
export const homeOf = (r?: Role) => (r === "KARIGAR" ? "/k" : r === "CUSTOMER" ? "/c" : "/dashboard");
