// ============================================================
// Background service worker
//
// Only job: talk to the Gemini API on behalf of content.js.
// Content scripts run in the page's own context, so a fetch()
// from content.js can be blocked by that page's CSP (connect-src).
// The service worker isn't subject to page CSP, so the network
// call happens here instead.
// ============================================================

const GEMINI_MODEL = "gemini-3.1-flash-lite";
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

const SYSTEM_PROMPT = `You help match a job applicant's profile value to the correct option in a web form's dropdown/select field.

For each field you are given:
- "key": the profile field this dropdown was matched to (e.g. "country", "degree")
- "label": the text near the field on the page (best guess at what it's asking)
- "intendedValue": the value from the applicant's profile that should go in this field
- "options": the exact list of selectable option strings available in that dropdown

Pick the option from "options" that best matches "intendedValue" in meaning (not just exact text). Examples: intendedValue "USA" may match option "United States"; intendedValue "Bachelor of Science in Computer Science" may match option "Bachelor's Degree".

If none of the options are a reasonable match, use null.

Respond with ONLY a JSON object, no other text, in this exact shape:
{"results":[{"id":"<field id>","selectedOption":"<one of the exact strings from that field's options, or null>"}]}`;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

    if (message.action !== "aiResolveFields") return;

    (async () => {

        try {

            const { geminiApiKey } = await chrome.storage.local.get(["geminiApiKey"]);

            if (!geminiApiKey) {
                sendResponse({ success: false, error: "No Gemini API key configured. Add one in the extension popup." });
                return;
            }

            if (!message.fields || message.fields.length === 0) {
                sendResponse({ success: true, results: [] });
                return;
            }

            const response = await fetch(`${GEMINI_URL}?key=${encodeURIComponent(geminiApiKey)}`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    systemInstruction: {
                        parts: [{ text: SYSTEM_PROMPT }]
                    },
                    contents: [
                        {
                            role: "user",
                            parts: [{ text: JSON.stringify({ fields: message.fields }) }]
                        }
                    ],
                    generationConfig: {
                        temperature: 0,
                        responseMimeType: "application/json"
                    }
                })
            });

            if (!response.ok) {
                const errText = await response.text();
                sendResponse({ success: false, error: `Gemini API error (${response.status}): ${errText}` });
                return;
            }

            const data = await response.json();
            const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";

            let parsed;
            try {
                parsed = JSON.parse(raw);
            } catch (e) {
                sendResponse({ success: false, error: "Couldn't parse Gemini response as JSON." });
                return;
            }

            sendResponse({ success: true, results: parsed.results || [] });

        } catch (error) {
            sendResponse({ success: false, error: String(error) });
        }

    })();

    // Keep the message channel open for the async sendResponse above.
    return true;

});