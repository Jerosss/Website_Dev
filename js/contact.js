const form = document.querySelector("#contact-form");
const draft = document.querySelector("#draft");

form.addEventListener("submit", (event) => {
    event.preventDefault();
    document.querySelector("#draft-email").textContent = document.querySelector("#email").value.trim();
    document.querySelector("#draft-message").textContent = document.querySelector("#message").value.trim();
    draft.hidden = false;
    document.querySelector("#draft-title").focus();
});

form.addEventListener("input", () => {
    draft.hidden = true;
});
form.querySelector("button").disabled = false;
