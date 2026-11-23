function initializePage() {
    // Wait until the page is ready so navigation and form elements exist.
    const currentPage = window.location.pathname.split("/").pop() || "indext.html";

    // Mark the current page in the navigation for assistive technologies.
    document.querySelectorAll(".TopBar nav a").forEach((link) => {
        if (link.getAttribute("href") === currentPage) {
            link.setAttribute("aria-current", "page");
        }
    });

    const contactForm = document.querySelector(".contact-form");

    if (contactForm) {
        // Require every contact field before allowing the form to continue.
        contactForm.querySelectorAll("input, textarea").forEach((field) => {
            field.required = true;
        });

        // Let visitors choose which email service should open with their message.
        const providerLabel = document.createElement("label");
        providerLabel.htmlFor = "email-provider";
        providerLabel.append("Email Provider");

        const providerSelect = document.createElement("select");
        providerSelect.id = "email-provider";
        providerSelect.name = "emailProvider";
        providerSelect.innerHTML = `
            <option value="gmail">Gmail</option>
            <option value="outlook">Outlook</option>
            <option value="yahoo">Yahoo Mail</option>
            <option value="default">Default Email App</option>
        `;

        providerLabel.appendChild(providerSelect);
        contactForm.insertBefore(providerLabel, contactForm.querySelector("button"));

        // Give the dynamically added provider menu the same appearance as the form fields.
        const providerStyles = document.createElement("style");
        providerStyles.textContent = `
            .contact-form select {
                width: 100%;
                min-height: 48px;
                border: 1px solid var(--line);
                border-radius: 12px;
                background: var(--field);
                padding: 0.95rem 1rem;
                font: inherit;
                color: var(--ink);
            }
        `;
        document.head.appendChild(providerStyles);

        contactForm.addEventListener("submit", (event) => {
            // Handle submission here instead of sending the form to a server.
            event.preventDefault();

            if (!contactForm.checkValidity()) {
                contactForm.reportValidity();
                return;
            }

            const firstName = contactForm.elements.firstName.value.trim();
            const lastName = contactForm.elements.lastName.value.trim();
            const senderEmail = contactForm.elements.email.value.trim();
            const message = contactForm.elements.message.value.trim();
            const recipientEmail = "j4meseros@gmail.com";
            const subject = encodeURIComponent(`Message from ${firstName} ${lastName}`);
            // Encode the text so spaces and punctuation work in email links.
            const body = encodeURIComponent(
                `Name: ${firstName} ${lastName}\nEmail: ${senderEmail}\n\n${message}`
            );
            const recipient = encodeURIComponent(recipientEmail);
            let emailUrl;

            // Build a compose link for the selected email provider.
            switch (providerSelect.value) {
                case "outlook":
                    emailUrl = `https://outlook.live.com/mail/deeplink/compose?to=${recipient}&subject=${subject}&body=${body}`;
                    break;
                case "yahoo":
                    emailUrl = `https://compose.mail.yahoo.com/?to=${recipient}&subject=${subject}&body=${body}`;
                    break;
                case "default":
                    emailUrl = `mailto:${recipientEmail}?subject=${subject}&body=${body}`;
                    break;
                case "gmail":
                default:
                    emailUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${recipient}&su=${subject}&body=${body}`;
                    break;
            }

            // Open webmail in a new tab, or launch the device's default email app.
            if (providerSelect.value === "default") {
                window.location.href = emailUrl;
            } else {
                window.open(emailUrl, "_blank", "noopener,noreferrer");
            }
        });
    }
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializePage);
} else {
    initializePage();
}
