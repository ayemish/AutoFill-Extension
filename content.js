// ============================================================
// Helpers for custom (non-native) dropdown support
// Generic: relies only on ARIA semantics, not site-specific
// class names, so it works across React/Vue/whatever sites
// that follow standard accessibility patterns.
// ============================================================

function isVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) {
        return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Polls fn() until it returns a truthy value or timeout elapses
async function waitUntil(fn, timeout = 800, interval = 50) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const result = fn();
        if (result) return result;
        await sleep(interval);
    }
    return null;
}

function fireMouseEvent(el, type) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
}

function firePointerEvent(el, type) {
    try {
        el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true }));
    } catch (e) {
        // PointerEvent not supported in this context; safe to ignore
    }
}

function simulateClick(el) {
    if (!el) return;
    try {
        el.scrollIntoView({ block: "center", behavior: "instant" });
    } catch (e) {}
    firePointerEvent(el, "pointerdown");
    fireMouseEvent(el, "mousedown");
    firePointerEvent(el, "pointerup");
    fireMouseEvent(el, "mouseup");
    fireMouseEvent(el, "click");
}

function simulateEscape(el) {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

// Some custom dropdowns only close via their internal state changing on
// selection, which synthetic (non-trusted) click events don't always
// trigger reliably. Force it closed through every mechanism these widgets
// commonly listen for: Escape key, blur, and an "outside click".
function forceCloseDropdown(trigger) {
    simulateEscape(trigger);
    try { trigger.blur(); } catch (e) {}
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

const STOPWORDS = new Set(["of", "in", "the", "and", "a", "an", "for", "to", "on", "at"]);

function significantWords(text) {
    return (text || "")
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(w => w && !STOPWORDS.has(w));
}

// Finds the option list associated with a trigger element
function getListForTrigger(trigger) {
    const controlsId = trigger.getAttribute("aria-controls") || trigger.getAttribute("aria-owns");
    if (controlsId) {
        const list = document.getElementById(controlsId);
        if (list) return list;
    }
    return null;
}

// Gathers candidate option elements once a dropdown has (hopefully) opened
function collectOptions(trigger) {
    const list = getListForTrigger(trigger);
    let options = [];

    if (list) {
        options = Array.from(list.querySelectorAll('[role="option"], li, [data-value]'));
    }

    if (!options.length) {
        // Fallback: many portal-rendered dropdowns don't wire aria-controls
        // correctly, so just look for any visible role="option" on the page.
        options = Array.from(document.querySelectorAll('[role="option"]'));
    }

    return options.filter(isVisible);
}

function matchOption(options, value) {
    const normalizedValue = normalize(value);
    if (!normalizedValue) return null;

    // Tier 1: exact text match
    let best = options.find(o => normalize(o.textContent) === normalizedValue);
    if (best) return best;

    // Tier 2: substring match (either direction)
    best = options.find(o => {
        const t = normalize(o.textContent);
        return t.includes(normalizedValue) || normalizedValue.includes(t);
    });
    if (best) return best;

    // Tier 3: word-overlap match. Handles cases like profile value
    // "Bachelor of Science in Computer Science" against a dropdown option
    // "Bachelor's Degree" — no substring relationship, but they clearly
    // share meaning. Pick the option sharing the most significant words,
    // breaking ties by preferring the shorter (more specific) option.
    const valueWords = new Set(significantWords(value));
    if (!valueWords.size) return null;

    let bestScore = 0;
    let bestOption = null;

    for (const option of options) {
        const optionWords = significantWords(option.textContent);
        let score = 0;
        for (const w of optionWords) {
            if (valueWords.has(w)) score++;
        }
        if (score > bestScore || (score === bestScore && score > 0 && bestOption && option.textContent.trim().length < bestOption.textContent.trim().length)) {
            bestScore = score;
            bestOption = option;
        }
    }

    return bestScore > 0 ? bestOption : null;
}

// Builds the same kind of searchable text used for native inputs,
// but for an arbitrary trigger element (div, button, input, etc.)
function getSearchableText(trigger) {
    let labelText = "";

    if (trigger.id) {
        const label = document.querySelector(`label[for="${trigger.id}"]`);
        if (label) labelText += " " + label.textContent;
    }

    const parentLabel = trigger.closest("label");
    if (parentLabel) labelText += " " + parentLabel.textContent;

    const labelledBy = trigger.getAttribute("aria-labelledby");
    if (labelledBy) {
        labelledBy.split(/\s+/).forEach(id => {
            const el = document.getElementById(id);
            if (el) labelText += " " + el.textContent;
        });
    }

    const previousElement = trigger.previousElementSibling;
    if (previousElement) labelText += " " + previousElement.textContent;

    // Libraries like React Select nest the actual role="combobox" input
    // several levels below the visible label (e.g. Greenhouse's forms),
    // so a plain previousElementSibling check on the trigger itself often
    // finds nothing. Climb up a few ancestor levels looking for a nearby
    // label instead.
    labelText += " " + findNearbyLabelText(trigger);

    return [
        trigger.getAttribute("name"),
        trigger.id,
        trigger.getAttribute("placeholder"),
        trigger.getAttribute("aria-label"),
        trigger.getAttribute("autocomplete"),
        trigger.getAttribute("title"),
        labelText
    ]
    .filter(Boolean)
    .join(" ");
}

// Walks up from a deeply-nested combobox looking for a label sitting a
// few DOM levels above it (common with React Select style widgets where
// the label is a sibling of an outer wrapper div, not of the input).
function findNearbyLabelText(trigger, maxLevels = 6) {
    let node = trigger;

    for (let i = 0; i < maxLevels && node && node !== document.body; i++) {

        const prev = node.previousElementSibling;

        if (prev) {
            const labelEl = prev.matches("label") ? prev : prev.querySelector("label");
            if (labelEl) {
                const text = labelEl.textContent.trim();
                if (text) return text;
            }

            // Otherwise take the sibling's own text if it's short enough
            // to plausibly be a label rather than another field's content.
            const text = prev.textContent.trim();
            if (text && text.length <= 80) return text;
        }

        node = node.parentElement;
    }

    return "";
}

// Fills any custom (non-native) dropdown widgets on the page.
// Handles two common patterns:
//   1. Clickable trigger (div/button with role="combobox" or
//      aria-haspopup) that opens a floating option list on click.
//   2. Typeahead input (role="combobox" on an <input>) where typing
//      filters a list that then needs an option clicked to register.
async function fillCustomDropdowns(profile) {

    const triggers = Array.from(document.querySelectorAll(
        '[role="combobox"], [aria-haspopup="listbox"], [aria-haspopup="true"]'
    ))
    .filter(el => el.tagName !== "SELECT")
    .filter(isVisible);

    // Dropdowns we recognized (matched a known profile key + had a value
    // to fill) but couldn't confidently pick an option for. Handed off to
    // the AI fallback pass once every other field has been attempted.
    const unresolved = [];

    for (const trigger of triggers) {

        const searchText = getSearchableText(trigger);
        const key = findProfileKey(searchText);

        console.log("[AutoFill] Trigger:", trigger, "| searchable text:", JSON.stringify(searchText), "| matched key:", key);

        if (!key) continue;

        let value = profile[key];
        if (key === "fullName") {
            value = `${profile.firstName || ""} ${profile.lastName || ""}`.trim();
        }
        if (!value) continue;

        try {

            if (trigger.tagName === "INPUT") {

                const nativeInputSetter = Object.getOwnPropertyDescriptor(
                    window.HTMLInputElement.prototype,
                    "value"
                )?.set;

                simulateClick(trigger);

                if (nativeInputSetter) {
                    nativeInputSetter.call(trigger, value);
                } else {
                    trigger.value = value;
                }

                trigger.dispatchEvent(new Event("input", { bubbles: true }));
                await sleep(300);

            } else {
                if (typeof trigger.focus === "function") trigger.focus();
                simulateClick(trigger);
                // Some custom dropdowns (Greenhouse's react-select forms
                // among them) only reliably render the option list once a
                // keyboard interaction fires too, not just mouse events.
                trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
            }

            const optionsTimeout = trigger.tagName === "INPUT" ? 2000 : 800;

            const options = await waitUntil(() => {
                const found = collectOptions(trigger);
                return found.length ? found : null;
            }, optionsTimeout);

            if (!options) {
                console.log(`[AutoFill] No options list appeared for "${key}" (trying to match "${value}")`);
                forceCloseDropdown(trigger);
                continue;
            }

            console.log(`[AutoFill] Options for "${key}":`, options.map(o => o.textContent.trim()));

            const match = matchOption(options, value);

            if (match) {
                console.log(`[AutoFill] Matched "${value}" -> option "${match.textContent.trim()}", clicking it now.`);
                simulateClick(match);
                await sleep(100);
                forceCloseDropdown(trigger);
                console.log(`[AutoFill] Filled dropdown ${key}: ${value}`);
            } else {
                console.log(`[AutoFill] No option matched "${value}" for "${key}", leaving for AI fallback.`);
                unresolved.push({
                    type: "customDropdown",
                    trigger,
                    key,
                    intendedValue: value,
                    label: searchText,
                    options: options.map(o => o.textContent.trim())
                });
                forceCloseDropdown(trigger);
            }

            await sleep(150);

        } catch (error) {
            console.error("Dropdown Fill Error:", error);
        }

    }

    return unresolved;

}

// ============================================================
// Main fill logic
// ============================================================

chrome.runtime.onMessage.addListener((message) => {

    if (message.action !== "fillForm") return;

    chrome.storage.local.get(
        ["profiles", "activeProfile"],
        async ({ profiles, activeProfile }) => {

            if (!profiles || profiles.length === 0) {
                alert("No profiles found.");
                return;
            }

            const active = profiles.find(p => p.id === activeProfile) || profiles[0];
            const profile = active.data;

            const fields = document.querySelectorAll("input, textarea, select");

            // Native setters for React/Vue compatibility
            const nativeInputSetter = Object.getOwnPropertyDescriptor(
                window.HTMLInputElement.prototype,
                "value"
            )?.set;

            const nativeTextareaSetter = Object.getOwnPropertyDescriptor(
                window.HTMLTextAreaElement.prototype,
                "value"
            )?.set;

            // <select> elements we recognized (matched a known profile key,
            // had a value to place) but couldn't match to an option. Handed
            // off to the AI fallback pass at the very end.
            const unresolvedSelects = [];

            fields.forEach(input => {

                // Skip inputs that are themselves custom-dropdown triggers;
                // those are handled by fillCustomDropdowns() below so we
                // don't fill them twice or fight over their value.
                if (input.getAttribute("role") === "combobox") return;

                let labelText = "";

                // Method 1: <label for="">
                if (input.id) {
                    const label = document.querySelector(`label[for="${input.id}"]`);
                    if (label) labelText += " " + label.textContent;
                }

                // Method 2: <label><input></label>
                const parentLabel = input.closest("label");
                if (parentLabel) {
                    labelText += " " + parentLabel.textContent;
                }

                // Method 3: Previous sibling
                const previousElement = input.previousElementSibling;
                if (previousElement) {
                    labelText += " " + previousElement.textContent;
                }

                // aria-labelledby support
                const labelledBy = input.getAttribute("aria-labelledby");
                if (labelledBy) {
                    labelledBy.split(/\s+/).forEach(id => {
                        const el = document.getElementById(id);
                        if (el) {
                            labelText += " " + el.textContent;
                        }
                    });
                }

                const searchableText = [
                    input.name,
                    input.id,
                    input.placeholder,
                    input.getAttribute("aria-label"),
                    input.getAttribute("autocomplete"),
                    input.title,
                    labelText
                ]
                .filter(Boolean)
                .join(" ");

                const key = findProfileKey(searchableText);

                if (!key) return;

                let value = profile[key];

                // Generate Full Name automatically
                if (key === "fullName") {
                    value = `${profile.firstName || ""} ${profile.lastName || ""}`.trim();
                }

                if (!value) return;

                try {

                    if (input.tagName === "SELECT") {

                        const normalizedValue = normalize(value);
                        let matched = false;

                        // Prefer an exact match before falling back to substring,
                        // so e.g. "US" doesn't get grabbed by "Russia" first.
                        for (const option of input.options) {
                            if (normalize(option.text) === normalizedValue || normalize(option.value) === normalizedValue) {
                                input.value = option.value;
                                matched = true;
                                break;
                            }
                        }

                        if (!matched) {
                            for (const option of input.options) {

                                const optionText = normalize(option.text);
                                const optionValue = normalize(option.value);

                                if (
                                    optionText.includes(normalizedValue) ||
                                    normalizedValue.includes(optionText) ||
                                    optionValue.includes(normalizedValue) ||
                                    normalizedValue.includes(optionValue)
                                ) {
                                    input.value = option.value;
                                    matched = true;
                                    break;
                                }
                            }
                        }

                        if (!matched) {
                            unresolvedSelects.push({
                                type: "select",
                                element: input,
                                key,
                                intendedValue: value,
                                label: searchableText,
                                options: Array.from(input.options).map(o => o.text.trim())
                            });
                            return;
                        }

                    } else {

                        if (input.tagName === "TEXTAREA" && nativeTextareaSetter) {
                            nativeTextareaSetter.call(input, value);
                        }
                        else if (input.tagName === "INPUT" && nativeInputSetter) {
                            nativeInputSetter.call(input, value);
                        }
                        else {
                            input.value = value;
                        }

                    }

                    input.dispatchEvent(new Event("input", { bubbles: true }));
                    input.dispatchEvent(new Event("change", { bubbles: true }));
                    input.dispatchEvent(new Event("blur", { bubbles: true }));

                    console.log(`Filled ${key}: ${value}`);

                } catch (error) {
                    console.error("Fill Error:", error);
                }

            });

            // Handle custom (non-native) dropdown widgets after native
            // fields are done, one at a time, so opened dropdowns don't
            // interfere with each other.
            const unresolvedDropdowns = await fillCustomDropdowns(profile);

            // Very last step: everything that was recognized (matched a
            // known profile key and had a value to place) but that we
            // couldn't confidently fill ourselves gets one shot at an
            // AI-assisted fill. We never do this for fields we didn't
            // already recognize.
            const unresolved = [...unresolvedSelects, ...unresolvedDropdowns];
            await resolveRemainingFieldsWithAI(unresolved);

        }
    );

});

// ============================================================
// AI fallback pass — runs once, at the very end, only on fields
// that were already recognized (matched a known profile key +
// had a value ready) but that the normal matching couldn't
// confidently fill. Does not touch unrecognized fields.
// ============================================================

async function resolveRemainingFieldsWithAI(unresolved) {

    if (!unresolved || unresolved.length === 0) return;

    console.log(`[AutoFill] ${unresolved.length} recognized field(s) left unfilled, asking AI fallback...`);

    // Give each entry a stable id so we can map the AI's answer back
    // to the right DOM element without sending DOM elements over
    // chrome.runtime.sendMessage (which only accepts serializable data).
    const withIds = unresolved.map((entry, i) => ({ ...entry, id: `f${i}` }));

    const payload = withIds.map(({ id, type, key, label, intendedValue, options }) => ({
        id, type, key, label, intendedValue, options
    }));

    let response;
    try {
        response = await chrome.runtime.sendMessage({
            action: "aiResolveFields",
            fields: payload
        });
    } catch (error) {
        console.error("[AutoFill] AI fallback request failed:", error);
        return;
    }

    if (!response || !response.success) {
        console.log("[AutoFill] AI fallback unavailable:", response?.error);
        return;
    }

    for (const result of response.results) {

        const entry = withIds.find(e => e.id === result.id);
        if (!entry || !result.selectedOption) continue;

        try {

            if (entry.type === "select") {

                const option = Array.from(entry.element.options).find(
                    o => o.text.trim() === result.selectedOption
                );

                if (!option) continue;

                entry.element.value = option.value;
                entry.element.dispatchEvent(new Event("input", { bubbles: true }));
                entry.element.dispatchEvent(new Event("change", { bubbles: true }));
                entry.element.dispatchEvent(new Event("blur", { bubbles: true }));

                console.log(`[AutoFill] AI fallback filled select "${entry.key}": ${result.selectedOption}`);

            } else if (entry.type === "customDropdown") {

                const trigger = entry.trigger;
                if (typeof trigger.focus === "function") trigger.focus();
                simulateClick(trigger);

                const options = await waitUntil(() => {
                    const found = collectOptions(trigger);
                    return found.length ? found : null;
                }, trigger.tagName === "INPUT" ? 2000 : 800);

                if (!options) {
                    forceCloseDropdown(trigger);
                    continue;
                }

                const option = options.find(o => o.textContent.trim() === result.selectedOption);

                if (option) {
                    simulateClick(option);
                    await sleep(100);
                    console.log(`[AutoFill] AI fallback filled dropdown "${entry.key}": ${result.selectedOption}`);
                }

                forceCloseDropdown(trigger);
                await sleep(150);

            }

        } catch (error) {
            console.error("[AutoFill] AI fallback fill error:", error);
        }

    }

}