// Supabase Edge Function: tree-diagnosis
// Accepts a symptom/observation payload, calls Google Gemini API,
// and returns a structured AI diagnostic report.

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.48.1";

const GEMINI_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-2.0-flash-lite",
];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface DiagnosisRequest {
  symptoms: string[];
  observations: string;
  severity: "mild" | "moderate" | "severe";
  speciesName?: string;
  photo_url?: string;
}

interface DiagnosisResponse {
  diagnosis: string;
  confidence: "High" | "Moderate" | "Low";
  likely_causes: string[];
  treatment_steps: string[];
  preventive_measures: string[];
  follow_up: string;
  disclaimer: string;
  model: string;
  ai_powered: boolean;
}

function buildPrompt(req: DiagnosisRequest): string {
  const symptomList =
    req.symptoms.length > 0
      ? req.symptoms.join(", ")
      : "No specific symptoms selected";

  return `You are an expert arborist and plant pathologist. A tree health triage report has been submitted with the following information:

Tree Species (if known): ${req.speciesName || "Unknown species"}
Observed Severity: ${req.severity.toUpperCase()}
Observed Symptoms: ${symptomList}
Field Observations: ${req.observations || "None provided"}

Please provide a structured diagnostic assessment. Your response MUST be a valid JSON object with this exact structure:
{
  "diagnosis": "One clear sentence naming the most likely condition or disease",
  "confidence": "High" | "Moderate" | "Low",
  "likely_causes": ["cause 1", "cause 2", "cause 3"],
  "treatment_steps": ["step 1", "step 2", "step 3", "step 4"],
  "preventive_measures": ["measure 1", "measure 2", "measure 3"],
  "follow_up": "Recommended follow-up timeline and next inspection milestone",
  "disclaimer": "AI-generated horticultural assessment. Consult a certified arborist for critical or high-value trees."
}

Base your assessment on established arboricultural science. Do not fabricate diagnoses. If symptoms are insufficient for a confident diagnosis, set confidence to "Low" and explain what additional information is needed in the diagnosis field. Return ONLY the JSON object, no additional text.`;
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

  const authHeader = req.headers.get("Authorization");
  const apiKeyHeader = req.headers.get("apikey");
  if (!authHeader && !apiKeyHeader) {
    return new Response(
      JSON.stringify({ error: "Unauthorized: Missing authorization or apikey header." }),
      {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }

  // If a user JWT (three dot-separated segments) is provided, verify it is valid & non-expired.
  // Anon / publishable keys (e.g. sb_publishable_...) allow public Tree Health Clinic access without falsifying user auth.
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const isUserJwt = bearerToken.split(".").length === 3 && bearerToken.startsWith("eyJ");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (isUserJwt && supabaseUrl && supabaseAnonKey) {
    const supabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader! } },
    });
    const { data: { user }, error: userError } = await supabaseClient.auth.getUser();
    if (userError || !user) {
      return new Response(
        JSON.stringify({ error: "Unauthorized: User session expired or invalid. Please sign in again." }),
        {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }
  } else if (bearerToken && !bearerToken.startsWith("sb_publishable_") && bearerToken !== supabaseAnonKey && !isUserJwt) {
    return new Response(
      JSON.stringify({ error: "Unauthorized: Malformed authorization token." }),
      {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }

  const geminiApiKey = Deno.env.get("GEMINI_API_KEY");
  if (!geminiApiKey) {
    return new Response(
      JSON.stringify({
        error: "GEMINI_API_KEY is not configured in Supabase Edge Function secrets.",
      }),
      {
        status: 503,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }

  let diagnosisReq: DiagnosisRequest;
  try {
    diagnosisReq = await req.json();
  } catch {
    return new Response(
      JSON.stringify({ error: "Invalid JSON in request body" }),
      {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }

  if (!Array.isArray(diagnosisReq.symptoms) || typeof diagnosisReq.severity !== "string") {
    return new Response(
      JSON.stringify({
        error: "Missing required fields: symptoms (array), severity (string)",
      }),
      {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }

  const prompt = buildPrompt(diagnosisReq);
  const geminiPayload = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 1024,
      responseMimeType: "application/json",
    },
  };

  let lastStatus = 502;
  let lastError = "Gemini diagnosis request failed";

  for (const model of GEMINI_MODELS) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiApiKey}`;
    try {
      const geminiResponse = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(geminiPayload),
      });

      if (!geminiResponse.ok) {
        lastStatus = geminiResponse.status;
        lastError = await geminiResponse.text();
        if ([404, 429, 503].includes(geminiResponse.status)) continue;
        break;
      }

      const geminiData = await geminiResponse.json();
      const generatedText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!generatedText) {
        lastStatus = 502;
        lastError = "Gemini returned empty diagnosis output";
        continue;
      }

      const cleaned = generatedText
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim();
      const parsedDiagnosis: Partial<DiagnosisResponse> = JSON.parse(cleaned);

      const response: DiagnosisResponse = {
        diagnosis: parsedDiagnosis.diagnosis || "Diagnosis could not be determined from the provided symptoms.",
        confidence: parsedDiagnosis.confidence || "Low",
        likely_causes: parsedDiagnosis.likely_causes || [],
        treatment_steps: parsedDiagnosis.treatment_steps || [],
        preventive_measures: parsedDiagnosis.preventive_measures || [],
        follow_up: parsedDiagnosis.follow_up || "Schedule follow-up inspection in 4 weeks.",
        disclaimer:
          parsedDiagnosis.disclaimer ||
          "AI-generated horticultural assessment. Consult a certified arborist for critical or high-value trees.",
        model,
        ai_powered: true,
      };

      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return new Response(
    JSON.stringify({ error: `AI diagnosis service error (${lastStatus}): ${lastError}` }),
    {
      status: lastStatus,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    }
  );
});
