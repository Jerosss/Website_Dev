(function () {
    // Add dark-mode colors and theme-toggle/focus styles before the page is painted.
    const themeStyles = document.createElement("style");
    themeStyles.textContent = `
        :root[data-theme="dark"] {
            --bg: #151515;
            --panel: #222222;
            --panel-soft: #292929;
            --ink: #f4f2ee;
            --muted: #b8b6b1;
            --line: rgba(244, 242, 238, 0.14);
            --shadow: rgba(0, 0, 0, 0.32);
            --button: #f4f2ee;
            --button-text: #151515;
            --field: #292929;
        }

        html,
        body {
            transition: background-color 0.25s ease, color 0.25s ease;
        }

        :root[data-theme="dark"] header {
            background: rgba(21, 21, 21, 0.92);
        }

        :root[data-theme="dark"] .contact-shell {
            background: linear-gradient(180deg, rgba(34,34,34,0.96), rgba(25,25,25,0.92));
        }

        :root[data-theme="dark"] .timeline::before {
            background: rgba(244, 242, 238, 0.18);
        }

        :root[data-theme="dark"] .milestone::before {
            border-color: var(--bg);
            box-shadow: 0 0 0 2px rgba(244, 242, 238, 0.18);
        }

        .theme-toggle {
            min-width: 72px;
            border: 1px solid var(--line);
            border-radius: 999px;
            background: transparent;
            color: var(--ink);
            padding: 0.55rem 0.8rem;
            font: inherit;
            font-size: 0.72rem;
            font-weight: 700;
            letter-spacing: 0.08em;
            text-transform: uppercase;
            cursor: pointer;
            transition: background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease;
        }

        .theme-toggle:hover,
        .theme-toggle:focus-visible {
            background: var(--ink);
            color: var(--bg);
        }

        .theme-toggle:focus-visible,
        .TopBar nav a:focus-visible,
        .contact-form input:focus-visible,
        .contact-form textarea:focus-visible,
        .contact-form select:focus-visible,
        .contact-form button:focus-visible,
        .Button-RM:focus-visible {
            outline: 2px solid var(--ink);
            outline-offset: 3px;
        }
    `;
    document.head.appendChild(themeStyles);

    // Use the visitor's saved choice, or their system preference on first visit.
    const savedTheme = localStorage.getItem("theme");
    const preferredTheme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    const initialTheme = savedTheme === "dark" || savedTheme === "light" ? savedTheme : preferredTheme;
    document.documentElement.setAttribute("data-theme", initialTheme);

    // Wait for the navigation to exist before adding the theme toggle.
    document.addEventListener("DOMContentLoaded", () => {
        const navList = document.querySelector(".TopBar nav ul");

        if (navList) {
            const themeItem = document.createElement("li");
            const themeToggle = document.createElement("button");
            themeToggle.type = "button";
            themeToggle.className = "theme-toggle";

            // Keep the button label and accessibility text in sync with the active theme.
            const updateThemeToggle = (theme) => {
                const isDark = theme === "dark";
                themeToggle.textContent = isDark ? "Light" : "Dark";
                themeToggle.setAttribute("aria-label", `Switch to ${isDark ? "light" : "dark"} theme`);
                themeToggle.setAttribute("title", `Switch to ${isDark ? "light" : "dark"} theme`);
                themeToggle.setAttribute("aria-pressed", String(isDark));
            };

            updateThemeToggle(initialTheme);

            themeToggle.addEventListener("click", () => {
                // Switch themes, save the choice for other pages, and update the button.
                const nextTheme = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
                document.documentElement.setAttribute("data-theme", nextTheme);
                localStorage.setItem("theme", nextTheme);
                updateThemeToggle(nextTheme);
            });

            themeItem.appendChild(themeToggle);
            navList.appendChild(themeItem);
        }
    });
})();
