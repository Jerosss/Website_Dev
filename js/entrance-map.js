(() => {
    let library;
    function load() {
        if (!library) library = new Promise((resolve,reject)=>{
            const css = document.createElement("link");
            css.rel = "stylesheet";
            css.href = "/js/vendor/leaflet/leaflet.css";
            document.head.append(css);
            const script = document.createElement("script");
            script.src = "/js/vendor/leaflet/leaflet.js";
            script.onload = ()=>resolve(window.L);
            script.onerror = reject;
            document.head.append(script);
        });
        return library;
    }
    async function openMap(box) {
        if (box.dataset.started) return;
        box.dataset.started = "1";
        try {
            const L = await load();
            const form = box.closest("form");
            const read = name=>form?.elements[name]?.value.trim();
            const coords = (lat,lng)=>lat && lng && Number.isFinite(+lat) && Number.isFinite(+lng) && Math.abs(lat)<=90 && Math.abs(lng)<=180 ? [+lat,+lng] : null;
            const entrance = ()=>form ? coords(read("latitude"),read("longitude")) : coords(box.dataset.lat,box.dataset.lng);
            const start = entrance() || coords(read("gate_lat"),read("gate_lng"));
            const map = L.map(box,{scrollWheelZoom:false}).setView(start || [0,0],start ? 18 : 2);
            const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{
                maxZoom:19,referrerPolicy:"strict-origin",
                attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
            }).addTo(map);
            const status = document.createElement("p");
            status.setAttribute("role","status");
            status.hidden = true;
            box.after(status);
            tiles.on("tileerror",()=>{
                status.textContent = form ? "Map tiles could not load. Enter the entrance coordinates below." : "Map tiles could not load. Follow the written directions above.";
                status.hidden = false;
            });
            let marker;
            function show(point) {
                if (!point) return;
                if (marker) marker.setLatLng(point);
                else {
                    const label = document.createElement("span");
                    label.textContent = box.dataset.label || "Student entrance";
                    marker = L.marker(point,{icon:L.divIcon({className:"entrance-pin",iconSize:[20,20],iconAnchor:[10,10]}),title:label.textContent}).addTo(map).bindTooltip(label);
                }
            }
            show(entrance());
            if (form) {
                map.on("click",event=>{
                    form.elements.latitude.value = event.latlng.lat.toFixed(6);
                    form.elements.longitude.value = event.latlng.wrap().lng.toFixed(6);
                    show(entrance());
                });
                for (const key of ["latitude","longitude","gate_lat","gate_lng"]) {
                    form.elements[key].addEventListener("change",()=>{
                        const point = entrance() || coords(read("gate_lat"),read("gate_lng"));
                        if (point) map.setView(point,18);
                        show(entrance());
                    });
                }
            }
            new ResizeObserver(()=>map.invalidateSize()).observe(box);
        } catch {
            box.textContent = "The map is unavailable. Use the written directions or entrance coordinates.";
        }
    }
    for (const box of document.querySelectorAll(".entrance-map")) {
        const details = box.closest("details");
        if (!details || details.open) openMap(box);
        details?.addEventListener("toggle",()=>{ if(details.open) openMap(box); });
    }
})();
