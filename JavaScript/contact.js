document.addEventListener('DOMContentLoaded', () => {
    const contactForm = document.querySelector('.contact-form');

    if (!contactForm) return;

    const contactEmail = 'j4meseros@gmail.com';

    const firstNameInput = contactForm.querySelector('input[name="firstName"]');
    const lastNameInput = contactForm.querySelector('input[name="lastName"]');
    const emailInput = contactForm.querySelector('input[name="email"]');
    const messageInput = contactForm.querySelector('textarea[name="message"]');
    const emailProviderSelect = contactForm.querySelector('select[name="emailProvider"]');

    const statusMessage = document.createElement('p');
    statusMessage.className = 'form-status';
    statusMessage.setAttribute('aria-live', 'polite');
    statusMessage.style.display = 'none';
    statusMessage.style.marginTop = '1rem';
    statusMessage.style.padding = '0.75rem 1rem';
    statusMessage.style.borderRadius = '10px';
    statusMessage.style.fontSize = '0.95rem';
    statusMessage.style.fontWeight = '600';
    contactForm.appendChild(statusMessage);
    contactForm.hidden = false;

    const showStatus = (message, isError = false) => {
        statusMessage.textContent = message;
        statusMessage.style.display = 'block';
        statusMessage.style.color = isError ? '#b3261e' : '#166534';
        statusMessage.style.background = isError ? '#fdecec' : '#eafaf1';
        statusMessage.style.border = isError ? '1px solid #f3b4b1' : '1px solid #b8dec5';
    };

    contactForm.addEventListener('submit', (event) => {
        event.preventDefault();

        const firstName = firstNameInput.value.trim();
        const lastName = lastNameInput.value.trim();
        const email = emailInput.value.trim();
        const message = messageInput.value.trim();

        if (!firstName || !lastName || !email || !message) {
            showStatus('Please complete all fields before sending your message.', true);
            return;
        }

        const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

        if (!emailPattern.test(email)) {
            showStatus('Please enter a valid email address.', true);
            emailInput.focus();
            return;
        }

        const subject = encodeURIComponent(`Contact message from ${firstName} ${lastName}`);
        const body = encodeURIComponent(
            `Name: ${firstName} ${lastName}\nEmail: ${email}\n\nMessage:\n${message}`
        );

        const encodedRecipient = encodeURIComponent(contactEmail);
        const provider = emailProviderSelect.value;
        let composeUrl;

        if (provider === 'gmail') {
            composeUrl = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodedRecipient}&su=${subject}&body=${body}`;
        } else if (provider === 'outlook') {
            composeUrl = `https://outlook.live.com/mail/0/deeplink/compose?to=${encodedRecipient}&subject=${subject}&body=${body}`;
        } else {
            composeUrl = `mailto:${encodedRecipient}?subject=${subject}&body=${body}`;
        }

        window.location.href = composeUrl;
    });
});
