/** Where the app is mounted, for the router: "/" locally, "/ostrakon" on GitHub Pages. */
export const basename = import.meta.env.BASE_URL.replace(/\/+$/, "") || "/";
