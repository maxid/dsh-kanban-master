/** Resolve DSH_HOME with the same relative/~ handling as the existing plugins. */
import os from "node:os";
import path from "node:path";
export function resolveDshHome(configured = process.env.DSH_HOME, userHome = os.homedir()) {
    if (!configured?.trim())
        return path.join(userHome, ".dsh");
    if (configured === "~")
        return userHome;
    if (/^~[\\/]/.test(configured))
        return path.resolve(path.join(userHome, configured.slice(2)));
    return path.resolve(configured);
}
//# sourceMappingURL=dsh-home.js.map