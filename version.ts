/** The version from package.json. Every screen that shows a version takes it from here. */
export { version as APP_VERSION } from './package.json';

/** The day this copy of the app was built, set by vite.config.ts. */
export const APP_BUILD_DATE: string = import.meta.env.VITE_BUILD_DATE;
