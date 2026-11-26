const form = document.querySelector("#contact-form");
const draft = document.querySelector("#draft");const status = document.querySelector("#contact-status");
const recipient = "j4meseros@gmail.com";
const subject = "Contact from Schedule Class Location";

function composeUrl(provider, email, message) {
    const body = `From: ${email}\n\n${message}`;
    const params = new URLSearchParams({ to: recipient, subject, body });

    switch (provider) {
        case "gmail":
            return `https://mail.google.com/mail/?view=cm&fs=1&${new URLSearchParams({ to: recipient, su: subject, body })}`;
        case "outlook":
            return `https://outlook.live.com/mail/0/deeplink/compose?${params}`;
        case "yahoo":
            return `https://compose.mail.yahoo.com/?${params}`;
        default: {
            const mailto = new URLSearchParams({ subject, body });
            return `mailto:${recipient}?${mailto}`;
        }
    }
}

form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;

    const email = document.querySelector("#email").value.trim();
    const message = document.querySelector("#message").value.trim();
    const provider = document.querySelector("#provider").value;
    document.querySelector("#draft-email").textContent = email;
    document.querySelector("#draft-message").textContent = message;
    draft.hidden = false;

    const composeWindow = window.open(composeUrl(provider, email, message), "_blank");
    if (composeWindow) {
        composeWindow.opener = null;
        status.textContent = "Your email draft is ready in a new tab. Review it there and press Send.";
    } else {
        status.textContent = "Your draft is ready below, but the email window was blocked. Allow pop-ups and try again.";
    }
    document.querySelector("#draft-title").focus();
});

form.addEventListener("input", () => {
    status.textContent = "";
});
form.addEventListener("change", () => {
    status.textContent = "";
den = true;
});
form.querySelector("button").disabled = false;
