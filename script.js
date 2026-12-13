
/* ==========================================
   WildfireGuard Punjab
   Complete JavaScript
   District-wise automatic data filling
   Existing HTML and CSS remain unchanged
   ========================================== */

const CSV_PATHS = [
    "data/WildfireGuard_Punjab_Dataset.csv",
    "data/WildfireGuard_Punjab_Dataset(1).csv"
];

const BOUNDARY_PATH = "data/punjab_boundary.geojson";

let map;
let riskLayer;
let fireLayer;
let boundaryLayer;
let wildfireRecords = [];
let selectedDistrictRecord = null;


// ==========================================
// 1. GENERAL HELPER FUNCTIONS
// ==========================================

function getElement(id) {
    return document.getElementById(id);
}

function setText(id, value) {
    const element = getElement(id);

    if (element) {
        element.textContent = value;
    }
}

function escapeHTML(value) {
    return String(value ?? "N/A").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function cleanValue(value) {
    let result = String(value ?? "").trim();

    result = result.replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
        return String.fromCodePoint(parseInt(hex, 16));
    });

    result = result.replace(/&#(\d+);/g, (match, decimal) => {
        return String.fromCodePoint(parseInt(decimal, 10));
    });

    result = result.replace(/&nbsp;/gi, " ");
    result = result.replace(/&amp;/gi, "&");
    result = result.replace(/^\*+/, "").replace(/\*+$/, "");

    return result.trim();
}

function normalize(value) {
    return cleanValue(value)
        .toLowerCase()
        .trim()
        .replace(/[\s-]+/g, "_");
}

function getNumber(value, fallback = 0) {
    if (
        value === null ||
        value === undefined ||
        String(value).trim() === ""
    ) {
        return fallback;
    }

    const number = Number(
        cleanValue(value).replace("%", "").trim()
    );

    return Number.isFinite(number) ? number : fallback;
}

function getField(record, ...names) {
    const keys = Object.keys(record || {});

    for (const name of names) {
        const matchingKey = keys.find(key =>
            normalize(key) === normalize(name)
        );

        if (
            matchingKey !== undefined &&
            String(record[matchingKey] ?? "").trim() !== ""
        ) {
            return cleanValue(record[matchingKey]);
        }
    }

    return "";
}


// ==========================================
// 2. RISK LEVEL AND RISK WHEEL
// ==========================================

function getRiskLevel(score) {
    if (score >= 0 && score <= 29) {
        return {
            level: "Low",
            color: "#2E8B57",
            className: "risk-low"
        };
    } else if (score >= 30 && score <= 59) {
        return {
            level: "Moderate",
            color: "#D6B83F",
            className: "risk-moderate"
        };
    } else if (score >= 60 && score <= 89) {
        return {
            level: "High",
            color: "#E88A36",
            className: "risk-high"
        };
    } else {
        return {
            level: "Very High",
            color: "#D94A45",
            className: "risk-extreme"
        };
    }
}

function updateRiskWheel(score) {
    score = Number(score);

    if (!Number.isFinite(score)) {
        return;
    }

    score = Math.max(0, Math.min(100, score));

    const wheel = getElement("riskCircle");
    const scoreText = getElement("riskScore");
    const levelText = getElement("riskLevel");

    if (!wheel || !scoreText || !levelText) {
        return;
    }

    const risk = getRiskLevel(score);

    scoreText.textContent = score.toFixed(1);
    levelText.textContent = risk.level;

    wheel.style.setProperty("--progress", score);
    wheel.style.setProperty("--risk-color", risk.color);

    wheel.classList.remove(
        "risk-low",
        "risk-moderate",
        "risk-high",
        "risk-extreme"
    );

    wheel.classList.add(risk.className);

    wheel.dataset.risk = risk.level
        .toLowerCase()
        .replace(/\s+/g, "-");
}


// ==========================================
// 3. CSV PARSER
// ==========================================

function parseCSV(text) {
    const rows = [];

    let row = [];
    let field = "";
    let insideQuotes = false;

    text = text.replace(/^\uFEFF/, "");

    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        const next = text[i + 1];

        if (char === '"' && insideQuotes && next === '"') {
            field += '"';
            i++;
        } else if (char === '"') {
            insideQuotes = !insideQuotes;
        } else if (char === "," && !insideQuotes) {
            row.push(field.trim());
            field = "";
        } else if (
            (char === "\n" || char === "\r") &&
            !insideQuotes
        ) {
            if (char === "\r" && next === "\n") {
                i++;
            }

            row.push(field.trim());

            if (row.some(item => item !== "")) {
                rows.push(row);
            }

            row = [];
            field = "";
        } else {
            field += char;
        }
    }

    if (field.length > 0 || row.length > 0) {
        row.push(field.trim());

        if (row.some(item => item !== "")) {
            rows.push(row);
        }
    }

    if (rows.length < 2) {
        throw new Error(
            "CSV file empty hai ya uska format invalid hai."
        );
    }

    const headers = rows[0].map(header => cleanValue(header));

    return rows.slice(1).map(values => {
        const record = {};

        headers.forEach((header, index) => {
            record[header] = cleanValue(values[index] ?? "");
        });

        return record;
    });
}


// ==========================================
// 4. LOAD CSV DATA
// ==========================================

async function fetchFirstAvailableCSV() {
    let lastError;

    for (const path of CSV_PATHS) {
        try {
            const response = await fetch(path, {
                cache: "no-store"
            });

            if (!response.ok) {
                throw new Error(
                    `${path} returned HTTP ${response.status}`
                );
            }

            const csvText = await response.text();
            const records = parseCSV(csvText);

            console.log("CSV loaded successfully:", path);
            console.log(
                "CSV columns:",
                Object.keys(records[0] || {})
            );

            return records;

        } catch (error) {
            lastError = error;

            console.warn(
                "CSV load failed:",
                path,
                error.message
            );
        }
    }

    throw lastError || new Error("CSV file load nahi hui.");
}


// ==========================================
// 5. DETERMINE WILDFIRE RISK LEVEL
// ==========================================

function getRiskInfo(record) {
    const score = getNumber(
        getField(
            record,
            "burning_risk_score",
            "risk_score",
            "risk_probability",
            "risk_percentage"
        ),
        NaN
    );

    const riskBand = normalize(
        getField(
            record,
            "burning_risk_band",
            "risk_level",
            "risk_band",
            "risk_category",
            "alert_level"
        )
    );

    if (
        riskBand.includes("very_high") ||
        riskBand.includes("extreme")
    ) {
        return {
            label: "Very High",
            color: "#D94A45"
        };
    }

    if (
        riskBand.includes("moderate") ||
        riskBand.includes("medium")
    ) {
        return {
            label: "Moderate",
            color: "#D6B83F"
        };
    }

    if (
        riskBand === "high" ||
        riskBand.includes("high_risk")
    ) {
        return {
            label: "High",
            color: "#E88A36"
        };
    }

    if (riskBand.includes("low")) {
        return {
            label: "Low",
            color: "#2E8B57"
        };
    }

    if (Number.isFinite(score) && score >= 0 && score <= 100) {
        const risk = getRiskLevel(score);

        return {
            label: risk.level,
            color: risk.color
        };
    }

    return {
        label: "Low",
        color: "#2E8B57"
    };
}


// ==========================================
// 6. CHECK FIRE STATUS
// ==========================================

function isFireDetected(record) {
    const status = normalize(
        getField(
            record,
            "fire_status",
            "fire_detection",
            "fire_detected",
            "fire_present",
            "stubble_fire"
        )
    );

    const fireCount = getNumber(
        getField(
            record,
            "fire_count_24h",
            "fire_count"
        ),
        0
    );

    const negativeStatuses = [
        "no_fire",
        "no",
        "false",
        "0",
        "not_detected",
        "not_detected_fire",
        "absent",
        "none"
    ];

    if (negativeStatuses.includes(status)) {
        return false;
    }

    const positiveStatus =
        status === "yes" ||
        status === "true" ||
        status === "1" ||
        status === "detected" ||
        status === "fire" ||
        status === "active" ||
        status === "burning" ||
        status.includes("fire_detected") ||
        status.includes("detected_fire");

    return positiveStatus || fireCount > 0;
}


// ==========================================
// 7. DISTRICT-WISE AUTOMATIC DATA FILLING
// ==========================================

// Get the latest record for a selected district.
function getLatestDistrictRecord(district) {
    const matchingRecords = wildfireRecords.filter(record =>
        normalize(getField(record, "district")) === normalize(district)
    );

    if (!matchingRecords.length) {
        return null;
    }

    matchingRecords.sort((a, b) => {
        const dateDifference =
            Date.parse(getField(b, "date")) -
            Date.parse(getField(a, "date"));

        if (Number.isFinite(dateDifference) && dateDifference !== 0) {
            return dateDifference;
        }

        return (
            getNumber(getField(b, "id"), 0) -
            getNumber(getField(a, "id"), 0)
        );
    });

    return matchingRecords[0];
}


// Create a numerical display score for the risk wheel.
// If the CSV has an actual numerical score, use it.
// Otherwise use a representative value for the CSV risk category.
function getDistrictDisplayScore(record) {
    const actualScore = getNumber(
        getField(
            record,
            "burning_risk_score",
            "risk_score",
            "risk_probability",
            "risk_percentage"
        ),
        NaN
    );

    if (
        Number.isFinite(actualScore) &&
        actualScore >= 0 &&
        actualScore <= 100
    ) {
        return actualScore;
    }

    const risk = getRiskInfo(record);

    const representativeScores = {
        "Low": 15,
        "Moderate": 45,
        "High": 75,
        "Very High": 95
    };

    return representativeScores[risk.label] ?? 15;
}


// Fill an input only when the dataset has that field.
function fillInputFromRecord(inputId, record, ...fieldNames) {
    const input = getElement(inputId);

    if (!input) {
        return;
    }

    const value = getField(record, ...fieldNames);

    if (value !== "") {
        input.value = value;
        input.dispatchEvent(new Event("input", {
            bubbles: true
        }));
        input.dispatchEvent(new Event("change", {
            bubbles: true
        }));
    }
}


// Display the selected district's actual dataset risk.
function displayDistrictRecord(record) {
    if (!record) {
        return;
    }

    const risk = getRiskInfo(record);
    const score = getDistrictDisplayScore(record);

    const district = getField(record, "district");
    const date = getField(record, "date");
    const fireStatus = getField(record, "fire_status");

    // Update risk wheel and result fields.
    updateRiskWheel(score);

    setText("riskScore", score.toFixed(1));
    setText("riskLevel", risk.label);
    setText("probability", `${score.toFixed(1)}%`);
    setText("alertLevel", risk.label);
    setText("spreadRisk", risk.label);

    let recommendation = "";

    if (risk.label === "Very High") {
        recommendation =
            `Very high risk recorded for ${district}. ` +
            "Increase monitoring and follow official fire-safety guidance.";
    } else if (risk.label === "High") {
        recommendation =
            `High risk recorded for ${district}. ` +
            "Increase monitoring and follow local fire-prevention guidance.";
    } else if (risk.label === "Moderate") {
        recommendation =
            `Moderate risk recorded for ${district}. ` +
            "Continue regular monitoring and avoid unsafe burning.";
    } else {
        recommendation =
            `Low risk recorded for ${district}. ` +
            "Continue routine monitoring and follow fire-safety guidance.";
    }

    setText("recommendation", recommendation);

    console.log("Selected district record:", {
        district,
        date,
        temperature: getField(record, "temperature", "temp"),
        humidity: getField(record, "humidity", "relative_humidity"),
        windSpeed: getField(record, "wind_speed", "wind"),
        riskLevel: risk.label,
        fireStatus,
        displayScore: score
    });
}


// Fill the form after district selection.
function fillDistrictData(district) {
    if (!district) {
        selectedDistrictRecord = null;
        return;
    }

    const record = getLatestDistrictRecord(district);

    if (!record) {
        alert("Is district ka record CSV mein nahi mila.");
        return;
    }

    selectedDistrictRecord = record;

    // These three fields exist in your current CSV.
    fillInputFromRecord(
        "temperature",
        record,
        "temperature",
        "temp"
    );

    fillInputFromRecord(
        "humidity",
        record,
        "humidity",
        "relative_humidity"
    );

    fillInputFromRecord(
        "wind",
        record,
        "wind_speed",
        "wind"
    );

    // Fill these only if the CSV contains them.
    fillInputFromRecord(
        "rainfall",
        record,
        "rainfall",
        "rain"
    );

    fillInputFromRecord(
        "ndvi",
        record,
        "ndvi"
    );

    fillInputFromRecord(
        "ndmi",
        record,
        "ndmi"
    );

    fillInputFromRecord(
        "nbr",
        record,
        "nbr"
    );

    fillInputFromRecord(
        "dryness",
        record,
        "dryness",
        "dryness_index"
    );

    fillInputFromRecord(
        "stubbleProbability",
        record,
        "stubble_probability",
        "stubbleProbability"
    );

    displayDistrictRecord(record);

    console.log(
        `Latest record loaded for ${district}:`,
        record
    );
}


// Create the district dropdown automatically.
function setupDistrictSelector(records) {
    const temperatureInput = getElement("temperature");

    const predictionSection =
        getElement("prediction") ||
        getElement("predictionSection");

    // Avoid creating duplicate dropdowns.
    if (getElement("districtSelect")) {
        return;
    }

    if (!temperatureInput && !predictionSection) {
        console.warn(
            "District dropdown nahi bana. Prediction section nahi mila."
        );
        return;
    }

    const districtNames = [
        ...new Set(
            records
                .map(record => getField(record, "district"))
                .filter(Boolean)
        )
    ].sort((a, b) => a.localeCompare(b));

    if (!districtNames.length) {
        console.warn("CSV mein district names nahi mile.");
        return;
    }

    const wrapper = document.createElement("div");

    wrapper.id = "districtSelectorWrapper";

    wrapper.style.marginBottom = "18px";
    wrapper.style.width = "100%";

    const label = document.createElement("label");

    label.htmlFor = "districtSelect";
    label.textContent = "Select Punjab District";
    label.style.display = "block";
    label.style.marginBottom = "7px";
    label.style.fontWeight = "600";

    const select = document.createElement("select");

    select.id = "districtSelect";
    select.style.width = "100%";
    select.style.padding = "11px";
    select.style.borderRadius = "7px";
    select.style.border = "1px solid #ccc";
    select.style.fontSize = "15px";
    select.style.backgroundColor = "#fff";

    const defaultOption = document.createElement("option");

    defaultOption.value = "";
    defaultOption.textContent = "-- Select District --";

    select.appendChild(defaultOption);

    districtNames.forEach(district => {
        const option = document.createElement("option");

        option.value = district;
        option.textContent = district;

        select.appendChild(option);
    });

    select.addEventListener("change", function () {
        fillDistrictData(this.value);
    });

    wrapper.appendChild(label);
    wrapper.appendChild(select);

    if (predictionSection) {
        predictionSection.insertBefore(
            wrapper,
            predictionSection.firstChild
        );
    } else {
        const formContainer =
            temperatureInput.closest("form") ||
            temperatureInput.parentElement.parentElement;

        formContainer.insertBefore(
            wrapper,
            formContainer.firstChild
        );
    }

    console.log("District dropdown created:", districtNames);
}


// ==========================================
// 8. INITIALIZE LEAFLET MAP
// ==========================================

function initializeMap() {
    if (typeof L === "undefined") {
        throw new Error(
            "Leaflet load nahi hua. HTML mein Leaflet JS check karo."
        );
    }

    if (!getElement("map")) {
        throw new Error(
            'HTML mein id="map" wala element nahi mila.'
        );
    }

    if (map) {
        return;
    }

    map = L.map("map").setView([30.9, 75.75], 7);

    L.tileLayer(
        "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
            maxZoom: 18,
            attribution: "&copy; OpenStreetMap contributors"
        }
    ).addTo(map);

    riskLayer = L.layerGroup().addTo(map);
    fireLayer = L.layerGroup().addTo(map);

    if (!getElement("wildfire-map-styles")) {
        const style = document.createElement("style");

        style.id = "wildfire-map-styles";

        style.textContent = `
            @keyframes wildfirePulse {
                0%, 100% {
                    transform: scale(1);
                    filter: drop-shadow(0 0 2px #ef4444);
                }

                50% {
                    transform: scale(1.28);
                    filter: drop-shadow(0 0 9px #f97316);
                }
            }

            .wildfire-fire-icon {
                background: transparent;
                border: none;
            }

            .wildfire-fire-emoji {
                display: block;
                font-size: 27px;
                line-height: 32px;
                text-align: center;
                animation: wildfirePulse 1s infinite ease-in-out;
                filter: drop-shadow(0 2px 2px rgba(0,0,0,.45));
                cursor: pointer;
            }

            .wildfire-popup {
                min-width: 210px;
                max-width: 290px;
                font-family: Arial, sans-serif;
                line-height: 1.45;
            }

            .wildfire-popup h3 {
                margin: 0 0 9px;
                color: #dc2626;
                font-size: 17px;
            }

            .wildfire-popup .popup-row {
                margin: 4px 0;
                overflow-wrap: anywhere;
            }

            .wildfire-popup .popup-label {
                font-weight: 700;
            }

            .wildfire-legend {
                background: white;
                padding: 10px 12px;
                border-radius: 8px;
                box-shadow: 0 1px 8px rgba(0,0,0,.25);
                line-height: 1.8;
                font: 13px Arial, sans-serif;
            }

            .wildfire-legend-title {
                font-weight: 700;
                margin-bottom: 4px;
            }

            .wildfire-legend-dot {
                display: inline-block;
                width: 12px;
                height: 12px;
                border-radius: 50%;
                margin-right: 7px;
                border: 1px solid rgba(0,0,0,.25);
            }
        `;

        document.head.appendChild(style);
    }

    addRiskLegend();

    setTimeout(() => {
        map.invalidateSize();
    }, 150);

    console.log("Leaflet map initialized.");
}


// ==========================================
// 9. MAP LEGEND
// ==========================================

function addRiskLegend() {
    const legend = L.control({
        position: "bottomright"
    });

    legend.onAdd = function () {
        const div = L.DomUtil.create(
            "div",
            "wildfire-legend"
        );

        div.innerHTML = `
            <div class="wildfire-legend-title">
                Wildfire Risk
            </div>

            <div>
                <span class="wildfire-legend-dot"
                style="background:#2E8B57"></span>
                Low
            </div>

            <div>
                <span class="wildfire-legend-dot"
                style="background:#D6B83F"></span>
                Moderate
            </div>

            <div>
                <span class="wildfire-legend-dot"
                style="background:#E88A36"></span>
                High
            </div>

            <div>
                <span class="wildfire-legend-dot"
                style="background:#D94A45"></span>
                Very High
            </div>

            <div>🔥 Detected Fire</div>
        `;

        L.DomEvent.disableClickPropagation(div);

        return div;
    };

    legend.addTo(map);
}


// ==========================================
// 10. LOAD PUNJAB BOUNDARY
// ==========================================

async function loadPunjabBoundary() {
    try {
        const response = await fetch(
            BOUNDARY_PATH,
            { cache: "no-store" }
        );

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const geojson = await response.json();

        if (boundaryLayer) {
            boundaryLayer.remove();
        }

        boundaryLayer = L.geoJSON(geojson, {
            style: {
                color: "#2563eb",
                weight: 2,
                opacity: 0.9,
                fillColor: "#60a5fa",
                fillOpacity: 0.04
            }
        }).addTo(map);

        console.log("Punjab boundary loaded.");

    } catch (error) {
        console.error(
            "Punjab boundary load nahi hui. File path check karo:",
            BOUNDARY_PATH,
            error
        );
    }
}


// ==========================================
// 11. FIRE MARKER POPUP
// ==========================================

function createFirePopup(record) {
    const fields = [
        ["District", getField(record, "district")],
        ["Date", getField(record, "date", "fire_date", "timestamp")],
        [
            "Fire Status",
            getField(record, "fire_status", "fire_detection", "fire_detected")
        ],
        [
            "Fire Confidence",
            getField(record, "fire_confidence", "confidence")
        ],
        [
            "Fire Count (24h)",
            getField(record, "fire_count_24h", "fire_count")
        ],
        [
            "Risk Score",
            getField(record, "burning_risk_score", "risk_score")
        ],
        [
            "Risk Level",
            getField(
                record,
                "burning_risk_band",
                "risk_level",
                "risk_band"
            )
        ],
        ["Alert Level", getField(record, "alert_level")],
        [
            "Recommended Action",
            getField(record, "recommended_action", "recommendation")
        ],
        [
            "Coordinates",
            `${getField(record, "latitude", "lat")}, ${
                getField(record, "longitude", "lon", "lng")
            }`
        ]
    ];

    const rows = fields.map(([label, value]) => `
        <div class="popup-row">
            <span class="popup-label">
                ${escapeHTML(label)}:
            </span>
            ${escapeHTML(value || "N/A")}
        </div>
    `).join("");

    return `
        <div class="wildfire-popup">
            <h3>🔥 Fire Detected</h3>
            ${rows}
        </div>
    `;
}


// ==========================================
// 12. LOAD RISK MAP AND DASHBOARD
// ==========================================

async function loadFireLocations() {
    try {
        const records = await fetchFirstAvailableCSV();

        if (!records.length) {
            throw new Error(
                "CSV mein koi data record nahi mila."
            );
        }

        // Store records for district dropdown.
        wildfireRecords = records;

        // Create dropdown after CSV data is loaded.
        setupDistrictSelector(wildfireRecords);

        riskLayer.clearLayers();
        fireLayer.clearLayers();

        const validCoordinates = [];

        let riskCount = 0;
        let fireCount = 0;
        let highRiskCount = 0;
        let skippedCount = 0;

        records.forEach(record => {
            const latitude = getNumber(
                getField(record, "latitude", "lat"),
                NaN
            );

            const longitude = getNumber(
                getField(record, "longitude", "lon", "lng"),
                NaN
            );

            if (
                !Number.isFinite(latitude) ||
                !Number.isFinite(longitude) ||
                latitude < -90 ||
                latitude > 90 ||
                longitude < -180 ||
                longitude > 180
            ) {
                skippedCount++;
                return;
            }

            const latLng = [latitude, longitude];
            const risk = getRiskInfo(record);

            const riskScore = getField(
                record,
                "burning_risk_score",
                "risk_score",
                "risk_probability",
                "risk_percentage"
            );

            validCoordinates.push(latLng);

            if (
                risk.label === "High" ||
                risk.label === "Very High"
            ) {
                highRiskCount++;
            }

            const riskCircle = L.circleMarker(latLng, {
                radius: 7,
                color: "#ffffff",
                weight: 1.5,
                opacity: 1,
                fillColor: risk.color,
                fillOpacity: 0.88
            });

            riskCircle.bindPopup(`
                <div class="wildfire-popup">
                    <h3 style="color:${risk.color}">
                        ${escapeHTML(risk.label)} Risk
                    </h3>

                    <div class="popup-row">
                        <span class="popup-label">District:</span>
                        ${escapeHTML(getField(record, "district") || "N/A")}
                    </div>

                    <div class="popup-row">
                        <span class="popup-label">Risk Score:</span>
                        ${escapeHTML(riskScore || "N/A")}
                    </div>

                    <div class="popup-row">
                        <span class="popup-label">Date:</span>
                        ${escapeHTML(getField(record, "date", "fire_date") || "N/A")}
                    </div>

                    <div class="popup-row">
                        <span class="popup-label">Fire Status:</span>
                        ${escapeHTML(getField(record, "fire_status", "fire_detection") || "N/A")}
                    </div>

                    <div class="popup-row">
                        <span class="popup-label">Alert Level:</span>
                        ${escapeHTML(getField(record, "alert_level") || risk.label)}
                    </div>

                    <div class="popup-row">
                        <span class="popup-label">Coordinates:</span>
                        ${escapeHTML(latitude)}, ${escapeHTML(longitude)}
                    </div>
                </div>
            `);

            riskCircle.addTo(riskLayer);
            riskCount++;

            if (isFireDetected(record)) {
                const fireIcon = L.divIcon({
                    className: "wildfire-fire-icon",
                    html: '<span class="wildfire-fire-emoji">🔥</span>',
                    iconSize: [32, 36],
                    iconAnchor: [16, 30],
                    popupAnchor: [0, -28]
                });

                const fireMarker = L.marker(latLng, {
                    icon: fireIcon,
                    zIndexOffset: 1000,
                    keyboard: true,
                    title: `Fire detected - ${
                        getField(record, "district") || "Unknown district"
                    }`
                });

                fireMarker.bindPopup(
                    createFirePopup(record),
                    { maxWidth: 320 }
                );

                fireMarker.addTo(fireLayer);
                fireCount++;
            }
        });

        if (validCoordinates.length) {
            map.fitBounds(
                L.latLngBounds(validCoordinates),
                {
                    padding: [25, 25],
                    maxZoom: 9
                }
            );
        }

        setText(
            "totalRecords",
            records.length.toLocaleString()
        );

        setText(
            "fireRecords",
            fireCount.toLocaleString()
        );

        setText(
            "highRiskRecords",
            highRiskCount.toLocaleString()
        );

        setText(
            "mapStatus",
            `Loaded ${riskCount} risk locations and ${fireCount} fire markers`
        );

        console.log("========== WildfireGuard ==========");
        console.log("Total CSV records:", records.length);
        console.log("Risk circles displayed:", riskCount);
        console.log("Fire markers displayed:", fireCount);
        console.log("High-risk records:", highRiskCount);
        console.log("Invalid coordinate rows skipped:", skippedCount);
        console.log("===================================");

        if (riskCount === 0) {
            console.warn(
                "Risk markers nahi bane. CSV ke latitude/longitude columns check karo."
            );
        }

    } catch (error) {
        console.error(
            "Risk/fire markers load nahi hue:",
            error
        );

        setText(
            "mapStatus",
            "Map data load failed. CSV path aur browser Console check karein."
        );
    }
}


// ==========================================
// 13. SCROLL TO PREDICTION SECTION
// ==========================================

function scrollToPrediction() {
    const section =
        getElement("prediction") ||
        getElement("predictionSection");

    if (section) {
        section.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    }
}


// ==========================================
// 14. WILDFIRE RISK PREDICTION
// ==========================================

function predictRisk() {
    const temperature = getNumber(
        getElement("temperature")?.value,
        35
    );

    const humidity = getNumber(
        getElement("humidity")?.value,
        40
    );

    const wind = getNumber(
        getElement("wind")?.value,
        10
    );

    const rainfall = getNumber(
        getElement("rainfall")?.value,
        0
    );

    const ndvi = getNumber(
        getElement("ndvi")?.value,
        0.45
    );

    const ndmi = getNumber(
        getElement("ndmi")?.value,
        0.04
    );

    const nbr = getNumber(
        getElement("nbr")?.value,
        0.66
    );

    const drynessRaw = getNumber(
        getElement("dryness")?.value,
        0.566
    );

    const stubbleRaw = getNumber(
        getElement("stubbleProbability")?.value,
        0.5
    );

    const dryness = Math.max(
        0,
        Math.min(1, drynessRaw)
    );

    const stubble = Math.max(
        0,
        Math.min(1, stubbleRaw)
    );

    const dryVegetation = 1 - Math.max(
        0,
        Math.min(1, ndmi + 0.5)
    );

    const vegetationFuel = Math.max(
        0,
        Math.min(1, (ndvi + 1) / 2)
    );

    const normalizedNBR = Math.max(
        0,
        Math.min(1, (nbr + 1) / 2)
    );

    let score =
        Math.max(
            0,
            Math.min(1, (temperature - 10) / 35)
        ) * 22 +

        (
            1 - Math.max(
                0,
                Math.min(1, humidity / 100)
            )
        ) * 18 +

        Math.max(
            0,
            Math.min(1, wind / 40)
        ) * 15 -

        Math.max(
            0,
            Math.min(1, rainfall / 50)
        ) * 12 +

        dryness * 18 +

        stubble * 17 +

        dryVegetation * 5 +

        vegetationFuel * 3 +

        (1 - normalizedNBR) * 2;

    score = Math.max(
        0,
        Math.min(100, score)
    );

    const risk = getRiskLevel(score);

    const level = risk.level;

    setText("riskScore", score.toFixed(1));
    setText("riskLevel", level);
    setText("probability", `${score.toFixed(1)}%`);
    setText("alertLevel", level);
    setText("spreadRisk", level);

    let recommendation;

    if (score >= 90) {
        recommendation =
            "Very high estimated risk. Increase monitoring, " +
            "check the area, and follow official fire-safety guidance.";
    } else if (score >= 60) {
        recommendation =
            "High estimated risk. Increase monitoring and " +
            "follow local fire-prevention guidance.";
    } else if (score >= 30) {
        recommendation =
            "Moderate estimated risk. Continue routine monitoring " +
            "and avoid unsafe burning.";
    } else {
        recommendation =
            "Low estimated risk. Continue routine monitoring " +
            "and follow local fire-safety guidance.";
    }

    setText("recommendation", recommendation);

    updateRiskWheel(score);

    console.log("Prediction result:", {
        score: score.toFixed(1),
        riskLevel: level,
        color: risk.color
    });

    return {
        score,
        level
    };
}


// ==========================================
// 15. INITIALIZE APPLICATION
// ==========================================

async function initializeApplication() {
    try {
        initializeMap();

        await Promise.all([
            loadPunjabBoundary(),
            loadFireLocations()
        ]);

        console.log(
            "WildfireGuard application initialized successfully."
        );

    } catch (error) {
        console.error(
            "Application initialization error:",
            error
        );
    }
}


// ==========================================
// 16. START APPLICATION
// ==========================================

document.addEventListener(
    "DOMContentLoaded",
    initializeApplication
);
