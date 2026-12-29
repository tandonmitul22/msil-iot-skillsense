/** Set to true to bring the Home page back (side bar, search and the "/" address). */
export const HOME_ON = false;
/** Local mode only (dev and e2e): the round test menu in the corner (AI on/off, move "today", approve everything).
    It drives the in-browser data, so the api-mode (production) build never shows it. */
export const TEST_MENU = import.meta.env.VITE_DATA_MODE !== "api";
