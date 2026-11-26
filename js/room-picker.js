(() => {
    const rooms = [...document.querySelector("#room-options").content.querySelectorAll("option")];
    for (const form of document.forms) {
        const building = form.querySelector('input[type="text"][name="building"],input:not([type])[name="building"]');
        const room = form.querySelector('input[type="text"][name="room"],input:not([type])[name="room"]');
        if (!building || !room) continue;
        const group = document.createElement("fieldset");
        const legend = document.createElement("legend");
        legend.textContent = "Class location";
        group.append(legend);
        const select = text => {
            const label = document.createElement("label");
            const el = document.createElement("select");
            label.append(text,el);
            group.append(label);
            return el;
        };
        const buildings = select("Building");
        const choices = select("Room");
        choices.name = "room_id";
        buildings.add(new Option("Type an unmapped location",""));
        for (const name of new Set(rooms.map(o=>o.dataset.building))) buildings.add(new Option(name,name));
        const hint = document.createElement("p");
        hint.setAttribute("aria-live","polite");
        group.append(hint);
        const original = rooms.find(o=>o.value === room.dataset.roomId);
        buildings.value = original?.dataset.building || "";
        function showDetails() {
            const option = choices.selectedOptions[0];
            hint.textContent = option?.dataset.floor ? option.dataset.floor+" · "+option.dataset.directions : "";
        }
        function filter() {
            choices.replaceChildren(new Option("Choose a room",""));
            rooms.filter(o=>o.dataset.building===buildings.value).forEach(o=>choices.add(o.cloneNode(true)));
            const mapped = Boolean(buildings.value);
            choices.disabled = !mapped;
            choices.required = mapped;
            for (const field of [building,room]) {
                field.disabled = mapped;
                field.closest("label").hidden = mapped;
            }
            showDetails();
        }
        building.closest("label").before(group);
        filter();
        if (original) choices.value = original.value;
        showDetails();
        buildings.addEventListener("change",filter);
        choices.addEventListener("change",showDetails);
    }
})();
