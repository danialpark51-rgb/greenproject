// Supabase Edge Function: plant-intelligence
// Handles:
// 1. action: "identify" -> Multi-modal Gemini Vision Plant Identification
// 2. action: "diagnose" -> Multi-modal Gemini Vision Plant Disease & Health Diagnosis
// 3. action: "care-advice" -> Gemini Contextual Smart Plant Care Advisor
// 4. action: "perenual-search" -> Server-side Proxy to Perenual Species API
// 5. action: "perenual-details" -> Server-side Proxy to Perenual Species Details

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY") || "";
const PERENUAL_API_KEY = Deno.env.get("PERENUAL_API_KEY") || "";

// Current active Gemini models with fallback cascade (gemini-1.5-flash was deprecated in v1beta)
const GEMINI_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
];

function parseGeminiJson(rawText: string): Record<string, unknown> {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  return JSON.parse(cleaned || "{}");
}

async function callGeminiWithFallback(
  parts: unknown[],
  temperature: number
): Promise<{ ok: true; data: Record<string, unknown>; model: string } | { ok: false; status: number; error: string }> {
  let lastStatus = 500;
  let lastErr = "Gemini request failed";

  for (const model of GEMINI_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          temperature,
          responseMimeType: "application/json",
        },
      }),
    });

    if (res.ok) {
      const payload = await res.json();
      const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        const blockReason = payload.promptFeedback?.blockReason || payload.candidates?.[0]?.finishReason;
        return {
          ok: false,
          status: 422,
          error: blockReason
            ? `Gemini could not process this request (${blockReason}). Try a clearer plant photograph.`
            : "Gemini API returned empty content.",
        };
      }
      try {
        return { ok: true, data: parseGeminiJson(rawText), model };
      } catch {
        return {
          ok: false,
          status: 502,
          error: "Gemini returned malformed JSON. Please retry.",
        };
      }
    }

    lastStatus = res.status;
    lastErr = await res.text();
    // Only fall back to next model if model was not found / unsupported / unavailable
    if (![404, 429, 503].includes(res.status)) {
      break;
    }
  }

  return {
    ok: false,
    status: lastStatus,
    error: `Gemini API error (${lastStatus}): ${lastErr}`,
  };
}

function sanitizePerenualValue(val: unknown): unknown {
  if (typeof val === "string") {
    if (val.includes("Upgrade Plans To Premium")) {
      return null;
    }
    return val.replace(/([?&]key=)[^&"'\s]+/gi, "$1REDACTED");
  }
  if (Array.isArray(val)) {
    return val.map(sanitizePerenualValue);
  }
  if (val && typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (k === "full_iframe") continue;
      out[k] = sanitizePerenualValue(v);
    }
    return out;
  }
  return val;
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    let payload: Record<string, any>;
    try {
      payload = await req.json();
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON in request payload." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const { action } = payload;

    if (!action) {
      return new Response(JSON.stringify({ error: "Missing required 'action' in request payload." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // =========================================================================
    // 1. AI PLANT IDENTIFICATION (Gemini Vision)
    // =========================================================================
    if (action === "identify") {
      if (!GEMINI_API_KEY) {
        return new Response(
          JSON.stringify({ error: "Gemini API key not configured on server (GEMINI_API_KEY missing in secrets)." }),
          { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { imageBase64, mimeType = "image/jpeg" } = payload;
      if (!imageBase64) {
        return new Response(JSON.stringify({ error: "Missing imageBase64 data for identification." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const prompt = `You are an expert botanical taxonomist and arborist. Analyze this plant photograph carefully.
Identify the plant species, family, observable characteristics, and confidence level.
If the image does not show a plant or is too blurry/unclear to identify, state that clearly in the response.

Return a STRICT JSON object with this exact structure (no markdown fences, just raw JSON):
{
  "identified": true,
  "commonName": "Primary Common Name",
  "scientificName": "Genus species",
  "family": "Botanical Family",
  "category": "Tree | Shrub | Perennial | Annual | Succulent | Vine | Fern | Grass | Other",
  "confidenceLevel": "High" | "Moderate" | "Low",
  "confidenceScore": 85,
  "confidenceExplanation": "Explanation of visual markers supporting this identification and any ambiguities.",
  "observableCharacteristics": ["trait 1", "trait 2", "trait 3"],
  "alternativeSpecies": [
    { "commonName": "Alternative 1", "scientificName": "Genus species", "distinction": "Why it might be this instead" }
  ],
  "careOverview": {
    "sunlight": "Full Sun | Partial Shade | Full Shade",
    "watering": "Low | Moderate | High",
    "soil": "Well-draining loam, pH 6.0-7.0",
    "hardinessZones": "Zone 4-9",
    "summary": "Brief 1-2 sentence care overview"
  }
}`;

      const cleanBase64 = String(imageBase64).replace(/^data:image\/[\w+.-]+;base64,/, "");
      const result = await callGeminiWithFallback(
        [
          { text: prompt },
          { inlineData: { mimeType, data: cleanBase64 } },
        ],
        0.2
      );

      if (!result.ok) {
        return new Response(JSON.stringify({ error: result.error }), {
          status: result.status,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ success: true, data: result.data, model: result.model }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // =========================================================================
    // 2. AI PLANT DISEASE & HEALTH DIAGNOSIS (Gemini Vision)
    // =========================================================================
    if (action === "diagnose") {
      if (!GEMINI_API_KEY) {
        return new Response(
          JSON.stringify({ error: "Gemini API key not configured on server (GEMINI_API_KEY missing in secrets)." }),
          { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { imageBase64, mimeType = "image/jpeg", plantName, symptoms = [], observations = "" } = payload;
      const symptomList = Array.isArray(symptoms) && symptoms.length > 0 ? symptoms.join(", ") : "None specifically selected";

      const prompt = `You are a certified plant pathologist and arborist specializing in plant health diagnostics.
Evaluate this plant specimen for diseases, pests, nutritional deficiencies, and environmental stress.
User Plant Name: ${plantName || "Not specified"}
Selected Symptoms: ${symptomList}
User Observations: ${observations || "None provided"}

Return a STRICT JSON object with this exact structure (no markdown fences, just raw JSON):
{
  "plantIdentified": "${plantName || "Identified from visual traits"}",
  "primaryIssue": "Name of most probable disease, pest, or stressor",
  "category": "Fungal | Bacterial | Viral | Pest | Nutrient Deficiency | Environmental Stress | Overwatering | Underwatering | Healthy",
  "severity": "Mild" | "Moderate" | "Severe",
  "confidence": "High" | "Moderate" | "Low",
  "visibleEvidence": ["Observation 1 from photo", "Observation 2 from symptoms"],
  "otherPlausibleCauses": ["Alternative cause 1", "Alternative cause 2"],
  "immediateActions": ["Action 1 to halt damage", "Action 2"],
  "treatmentRecommendations": ["Eco-friendly treatment 1", "Treatment step 2"],
  "preventionAdvice": ["Cultural practice 1 to prevent recurrence", "Cultural practice 2"],
  "monitoringGuidance": "Inspection timeline (e.g. check leaf undersides every 48 hours for 2 weeks)",
  "disclaimer": "AI diagnosis provides observational horticultural assessment. For high-value crops or severe outbreaks, consult your local agricultural extension service or certified arborist."
}`;

      const contentsParts: unknown[] = [{ text: prompt }];
      if (imageBase64) {
        contentsParts.push({
          inlineData: {
            mimeType,
            data: String(imageBase64).replace(/^data:image\/[\w+.-]+;base64,/, ""),
          },
        });
      }

      const result = await callGeminiWithFallback(contentsParts, 0.2);
      if (!result.ok) {
        return new Response(JSON.stringify({ error: result.error }), {
          status: result.status,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ success: true, data: result.data, model: result.model }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // =========================================================================
    // 3. SMART PLANT CARE ADVISOR (Gemini Contextual Generation)
    // =========================================================================
    if (action === "care-advice") {
      if (!GEMINI_API_KEY) {
        return new Response(
          JSON.stringify({ error: "Gemini API key not configured on server (GEMINI_API_KEY missing in secrets)." }),
          { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { plantName, scientificName, location, weatherContext, indoorOutdoor = "Outdoor", userNotes = "" } = payload;
      if (!plantName) {
        return new Response(JSON.stringify({ error: "Missing plantName for care advisor." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const prompt = `You are a professional horticulturist creating a comprehensive, personalized plant care regimen.
Target Plant: ${plantName} (${scientificName || "Species unknown"})
Environment: ${indoorOutdoor}
User Location: ${location || "Temperate climate"}
Current Weather Context: ${JSON.stringify(weatherContext || "Standard seasonal conditions")}
User Notes: ${userNotes || "None"}

Generate a personalized, scientifically grounded plant care plan.
Return a STRICT JSON object with this exact structure (no markdown fences, just raw JSON):
{
  "plantName": "${plantName}",
  "careSummary": "1-2 sentence high-level summary of care difficulty and key focus.",
  "watering": {
    "frequency": "e.g., Every 5-7 days when top 2 inches feel dry",
    "guidance": "Detailed watering method, tap vs rainwater, winter reduction",
    "weatherAdjustment": "Guidance on adjusting for high heat or recent rain"
  },
  "sunlight": {
    "requirement": "Full Sun | Partial Sun | Partial Shade | Full Shade",
    "hoursPerDay": "6+ hours direct sunlight",
    "guidance": "Placement tips, avoiding scorching or legginess"
  },
  "soil": {
    "type": "Loam | Sandy-Loam | Acidic | Peaty | Well-drained cactus mix",
    "phRange": "6.0 - 7.0",
    "drainage": "Must have drainage holes / well-aerated",
    "fertilizer": "Balanced 10-10-10 slow release every 6 weeks in spring/summer"
  },
  "temperatureAndHumidity": {
    "idealTempRange": "18°C - 26°C (65°F - 78°F)",
    "frostTolerance": "Hardy down to -10°C | Frost tender, bring indoors below 5°C",
    "humidity": "Moderate (40-60%)"
  },
  "maintenance": {
    "pruning": "Prune dead or crossed branches in late winter before bud burst",
    "repotting": "Every 2-3 years in spring if rootbound",
    "growthRate": "Slow | Moderate | Fast"
  },
  "seasonalCalendar": {
    "spring": "Actionable task for spring",
    "summer": "Actionable task for summer",
    "autumn": "Actionable task for autumn",
    "winter": "Actionable task for winter"
  },
  "commonMistakes": [
    "Mistake 1 (e.g. overwatering causing root rot)",
    "Mistake 2"
  ],
  "alerts": [
    "Important caution 1"
  ]
}`;

      const result = await callGeminiWithFallback([{ text: prompt }], 0.3);
      if (!result.ok) {
        return new Response(JSON.stringify({ error: result.error }), {
          status: result.status,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ success: true, data: result.data, model: result.model }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // =========================================================================
    // 4. PERENUAL PLANT SPECIES SEARCH PROXY
    // =========================================================================
    if (action === "perenual-search") {
      if (!PERENUAL_API_KEY) {
        return new Response(
          JSON.stringify({ error: "Perenual API key not configured on server (PERENUAL_API_KEY missing in secrets)." }),
          { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { q = "", page = 1, order = "asc", edible, poisonous, cycle, watering, sunlight, indoor } = payload;
      const url = new URL("https://perenual.com/api/species-list");
      url.searchParams.set("key", PERENUAL_API_KEY);
      if (q) url.searchParams.set("q", q);
      if (page) url.searchParams.set("page", String(page));
      if (order) url.searchParams.set("order", order);
      if (edible !== undefined && edible !== null) url.searchParams.set("edible", String(edible));
      if (poisonous !== undefined && poisonous !== null) url.searchParams.set("poisonous", String(poisonous));
      if (cycle) url.searchParams.set("cycle", cycle);
      if (watering) url.searchParams.set("watering", watering);
      if (sunlight) url.searchParams.set("sunlight", sunlight);
      if (indoor !== undefined && indoor !== null) url.searchParams.set("indoor", String(indoor));

      const perenualRes = await fetch(url.toString());
      if (!perenualRes.ok) {
        const errText = await perenualRes.text();
        return new Response(
          JSON.stringify({ error: `Perenual API returned ${perenualRes.status}: ${errText}` }),
          { status: perenualRes.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const rawData = await perenualRes.json();
      const data = sanitizePerenualValue(rawData);
      return new Response(JSON.stringify({ success: true, data }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // =========================================================================
    // 5. PERENUAL PLANT SPECIES DETAILS PROXY
    // =========================================================================
    if (action === "perenual-details") {
      if (!PERENUAL_API_KEY) {
        return new Response(
          JSON.stringify({ error: "Perenual API key not configured on server (PERENUAL_API_KEY missing in secrets)." }),
          { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { id } = payload;
      if (!id) {
        return new Response(JSON.stringify({ error: "Missing species id for details lookup." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const url = `https://perenual.com/api/species/details/${encodeURIComponent(id)}?key=${PERENUAL_API_KEY}`;
      const perenualRes = await fetch(url);

      if (!perenualRes.ok) {
        const errText = await perenualRes.text();
        return new Response(
          JSON.stringify({ error: `Perenual API returned ${perenualRes.status}: ${errText}` }),
          { status: perenualRes.status, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const rawData = await perenualRes.json();
      const data = sanitizePerenualValue(rawData);
      return new Response(JSON.stringify({ success: true, data }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: `Unknown action: '${action}'` }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
