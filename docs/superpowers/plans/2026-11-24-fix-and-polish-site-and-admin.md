# Fix and Polish Site and Admin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix all remaining issues, bugs, missing features, color inconsistencies, and admin panel errors across both the campus site and admin panel.

**Architecture:** Systematic audit and fix of CSS styling/variables, light/dark theme toggle persistence across views, admin panel error handling and robustness, and asset build/deployment verification.

**Tech Stack:** Cloudflare Workers, D1 Database, Vanilla HTML/CSS/JS, Wrangler.

**Spec:** User request to fix all site/admin issues and polish polish polish.

## Global Constraints
- Keep light/dark theme toggle fully responsive and persistent via `localStorage`.
- Ensure all admin views and student/teacher views render without CSS or script errors.
- Ensure all build scripts correctly copy all assets (`build-campus-assets.mjs`, `build-admin-assets.mjs`).

## Review Focus
1. Theme toggle flash on page load (ensure inline script or early DOM application prevents flash).
2. Admin panel styling consistency with the campus site.
3. Form validation and CSRF protection on forms.
4. Asset path resolution in Wrangler and Workers.
5. Responsive mobile layout for theme toggle and headers.

---

### Task 1: Polish Theme Toggle & Prevent Flash of Wrong Theme

**Files:**
- Modify: `js/theme.js`
- Modify: `home.html`, `about.html`, `contact.html`, `login.html`, `server/views/schedule.html` (or inline script head snippet)

**Interfaces:**
- Consumes: `localStorage['theme']`
- Produces: `document.documentElement` `data-theme` attribute set immediately on load.

- [ ] **Step 1: Update `js/theme.js` to apply theme immediately before DOMContentLoaded to prevent FOUC (Flash of Unstyled/Wrong Content)**
- [ ] **Step 2: Add smooth icon/label to theme toggle button (`☀️ Light` / `🌙 Dark`)**
- [ ] **Step 3: Verify build scripts copy `js/theme.js` correctly**
- [ ] **Step 4: Commit**
