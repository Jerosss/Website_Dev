import { esc as escape } from './timetable-view.mjs';

/**
 * Shared admin page shell for both Node and Cloudflare Worker runtimes.
 * Both must produce identical HTML structure for visual consistency.
 */
const DEFAULT_CSS = [
    '/CSS-File/site.css',
    '/CSS-File/admin.css',
];

/**
 * Theme bootstrap, inlined before stylesheets to prevent a flash of the wrong theme.
 * Same snippet as every campus page; exported so the Worker can hash it for its CSP.
 */
export const THEME_BOOTSTRAP = "(function(){try{var s=localStorage.getItem('theme');var d=window.matchMedia('(prefers-color-scheme: dark)').matches;document.documentElement.setAttribute('data-theme',s||(d?'dark':'light'));}catch(_){}})()";

/**
 * Build the admin page HTML.
 * @param {Object} opts
 * @param {string} opts.title - Page title (appears in <title> and <h1>)
 * @param {string} opts.content - Main content HTML
 * @param {Object} opts.actor - { email, role } current admin actor
 * @param {string} opts.path - Current path (for aria-current)
 * @param {Array<{route: string, label: string, ownerOnly?: boolean}>} opts.nav - Navigation items
 * @param {string} opts.brandHref - Brand link destination
 * @param {string} opts.logoutHref - Logout link/form destination
 * @param {string} opts.logoutMethod - 'form' or 'link'
 * @param {string} opts.csrf - CSRF token (for logout form)
 * @param {string[]} [opts.css] - Additional CSS paths (default: site.css + admin.css)
 * @param {string} [opts.skipLinkTarget='#main'] - Skip link target
 */
export function createAdminPage({
    title,
    content,
    actor,
    path,
    nav,
    brandHref,
    logoutHref,
    logoutMethod,
    csrf,
    css = DEFAULT_CSS,
    skipLinkTarget = '#main',
}) {
    const navHtml = nav
        .filter(item => !item.ownerOnly || actor.role === 'owner')
        .map(item =>
            `<a href="${escape(item.route)}"${item.route === path ? ' aria-current="page"' : ''}>${escape(item.label)}</a>`
        )
        .join(' ');

    const cssLinks = css.map(href => `<link rel="stylesheet" href="${escape(href)}">`).join('');

    const logoutHtml = logoutMethod === 'form'
        ? `<form action="${escape(logoutHref)}" method="post"><input type="hidden" name="csrf" value="${escape(csrf)}"><button>Log out</button></form>`
        : `<a href="${escape(logoutHref)}">Sign out</a>`;

    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} | SCL Administration</title><link rel="icon" href="/Images/Logo-Icon.ico"><script>${THEME_BOOTSTRAP}</script>${cssLinks}<script src="/js/theme.js" defer></script></head><body class="admin"><a class="skip-link" href="${escape(skipLinkTarget)}">Skip to content</a><header><div class="wrap header-row"><a class="brand" href="${escape(brandHref)}"><img src="/Images/Logo.png" width="48" height="48" alt="">Schedule Class Location - AE</a>${logoutHtml}</div></header><main id="main" class="wrap"><p class="context">Administration · ${escape(actor.email)}</p><h1>${escape(title)}</h1><nav class="tabs">${navHtml}</nav>${content}</main></body></html>`;
}

/** Node-specific defaults */
export const nodeDefaults = {
    brandHref: '/admin',
    logoutHref: '/logout',
    logoutMethod: 'form',
    skipLinkTarget: '#main',
    css: DEFAULT_CSS,
};

/** Worker-specific defaults */
export const workerDefaults = {
    brandHref: '/',
    logoutHref: '/cdn-cgi/access/logout',
    logoutMethod: 'link',
    skipLinkTarget: '#main',
    css: [...DEFAULT_CSS, '/CSS-File/schedule.css'],
};

/** Standard Worker admin navigation */
export const workerNav = [
    { route: '/accounts', label: 'Accounts' },
    { route: '/admin/rooms', label: 'Campus rooms' },
    { route: '/admin/semester-settings', label: 'Semester timetables' },
    { route: '/schedules', label: 'Schedules' },
    { route: '/conflicts', label: 'Time conflicts' },
    { route: '/staff', label: 'Administrators', ownerOnly: true },
];

/** Standard Node admin navigation (view-based) */
export function nodeNav(view, views) {
    return Object.entries(views).map(([key, label]) => ({
        route: `/admin?${new URLSearchParams({ view, ...(key !== 'students' ? { id: key } : {}) })}`,
        label,
    }));
}