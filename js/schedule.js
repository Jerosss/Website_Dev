const daySelect = document.querySelector("#day");
const meetings = document.querySelectorAll("#meetings .meeting");
const status = document.querySelector("#schedule-status");

function showDay() {
    let count = 0;
    for (const meeting of meetings) {
        meeting.hidden = daySelect.value !== "" && meeting.dataset.day !== daySelect.value;
        if (!meeting.hidden) count++;
    }
    const day = daySelect.value || "All days";
    status.textContent = `${day} · ${count} ${count === 1 ? "entry" : "entries"}`;
}

daySelect.addEventListener("change", showDay);
window.addEventListener("pageshow", event => {
    if (event.persisted) window.location.reload();
});
showDay();
document.querySelector("#day-filter").hidden = false;
