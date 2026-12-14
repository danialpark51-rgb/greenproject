import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const MAX_IMAGE_BASE64_CHARS = 14_000_000; // ~10MB binary decoded
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function cleanAndParseJson<T>(rawText: string | undefined): T {
  const cleaned = (rawText ?? '{}')
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

function stripDataUrlPrefix(raw: string): { base64: string; detectedMime?: string } {
  const match = raw.match(/^data:([^;]+);base64,(.+)$/s);
  if (match) {
    return { base64: match[2].trim(), detectedMime: match[1].trim().toLowerCase() };
  }
  return { base64: raw.trim() };
}

function handleGeminiRouteError(res: Response, err: unknown, contextLabel: string) {
  const errObj = err as { status?: number; message?: string };
  const status = typeof errObj?.status === 'number' && errObj.status >= 400 ? errObj.status : 502;
  let rawMessage = errObj?.message || (err instanceof Error ? err.message : 'Unexpected Gemini AI service failure.');

  try {
    const parsedErr = JSON.parse(rawMessage);
    if (parsedErr?.error?.message) {
      rawMessage = String(parsedErr.error.message);
    }
  } catch {
    // rawMessage is plain text
  }

  if (status === 403 || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return res.status(403).json({
      error: 'Gemini API authentication failed. Please verify GEMINI_API_KEY in the Settings > Secrets panel.',
    });
  }
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return res.status(429).json({
      error: 'Gemini AI rate or quota limit reached. Please wait a moment and try again.',
    });
  }
  if (status === 503 || rawMessage.includes('UNAVAILABLE') || rawMessage.toLowerCase().includes('high demand')) {
    return res.status(503).json({
      error: 'The AI service is temporarily experiencing high demand. Please retry in a few seconds.',
    });
  }

  console.error(`[Greenverse API:${contextLabel}]`, rawMessage);
  return res.status(status).json({ error: rawMessage });
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const geminiConfigured = Boolean(
      process.env.GEMINI_API_KEY &&
      process.env.GEMINI_API_KEY.trim() !== '' &&
      process.env.GEMINI_API_KEY.trim() !== 'MY_GEMINI_API_KEY'
    );
    res.json({
      ok: true,
      service: 'greenverse-server',
      geminiConfigured,
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/ai/plant-intelligence', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini AI key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI plant identification, diagnosis, and care plans.',
      });
    }

    const body = req.body as Record<string, unknown>;
    const action = typeof body?.action === 'string' ? body.action : '';

    try {
      if (action === 'identify') {
        const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
        if (!rawImage) {
          return res.status(400).json({ error: 'Missing imageBase64 data for identification.' });
        }
        const { base64, detectedMime } = stripDataUrlPrefix(rawImage);
        const mimeType = (detectedMime || (typeof body.mimeType === 'string' ? body.mimeType : 'image/jpeg')).toLowerCase();

        if (!ALLOWED_MIME_TYPES.has(mimeType)) {
          return res.status(400).json({ error: `Unsupported image MIME type: ${mimeType}` });
        }
        if (base64.length > MAX_IMAGE_BASE64_CHARS) {
          return res.status(413).json({ error: 'Image payload exceeds 10MB limit. Please upload a smaller image.' });
        }

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              {
                text: 'You are an expert botanical taxonomist and arborist. Analyze this plant photograph carefully. Identify the plant species, botanical family, observable traits, alternative lookalikes, and concise care requirements. If the image is unclear or does not contain a plant, set identified=false and explain clearly in confidenceExplanation.',
              },
              {
                inlineData: {
                  mimeType,
                  data: base64,
                },
              },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              required: [
                'identified',
                'commonName',
                'scientificName',
                'family',
                'category',
                'confidenceLevel',
                'confidenceScore',
                'confidenceExplanation',
                'observableCharacteristics',
                'alternativeSpecies',
                'careOverview',
              ],
              properties: {
                identified: { type: Type.BOOLEAN },
                commonName: { type: Type.STRING },
                scientificName: { type: Type.STRING },
                family: { type: Type.STRING },
                category: { type: Type.STRING },
                confidenceLevel: { type: Type.STRING },
                confidenceScore: { type: Type.NUMBER },
                confidenceExplanation: { type: Type.STRING },
                observableCharacteristics: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                alternativeSpecies: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    required: ['commonName', 'scientificName', 'distinction'],
                    properties: {
                      commonName: { type: Type.STRING },
                      scientificName: { type: Type.STRING },
                      distinction: { type: Type.STRING },
                    },
                  },
                },
                careOverview: {
                  type: Type.OBJECT,
                  required: ['sunlight', 'watering', 'soil', 'hardinessZones', 'summary'],
                  properties: {
                    sunlight: { type: Type.STRING },
                    watering: { type: Type.STRING },
                    soil: { type: Type.STRING },
                    hardinessZones: { type: Type.STRING },
                    summary: { type: Type.STRING },
                  },
                },
              },
            },
          },
        });

        const parsed = cleanAndParseJson<Record<string, unknown>>(response.text);
        return res.json({ success: true, data: parsed, model: 'gemini-4-hydrogen' });
      }

      if (action === 'diagnose') {
        const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
        const plantName = typeof body.plantName === 'string' ? body.plantName.trim() : '';
        const symptoms = Array.isArray(body.symptoms) ? body.symptoms.map(String) : [];
        const observations = typeof body.observations === 'string' ? body.observations.trim() : '';

        if (!rawImage && symptoms.length === 0 && !observations) {
          return res.status(400).json({ error: 'Provide a plant photograph, selected symptoms, or observation notes.' });
        }

        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
          {
            text: `You are a certified plant pathologist and arborist specializing in plant health diagnostics. Evaluate this specimen for diseases, pests, nutrient deficiencies, or environmental stress and populate every field in the JSON schema.
Plant Name: ${plantName || 'Not specified'}
Reported Symptoms: ${symptoms.length > 0 ? symptoms.join(', ') : 'None selected'}
Field Observations: ${observations || 'None provided'}`,
          },
        ];

        if (rawImage) {
          const { base64, detectedMime } = stripDataUrlPrefix(rawImage);
          const mimeType = (detectedMime || (typeof body.mimeType === 'string' ? body.mimeType : 'image/jpeg')).toLowerCase();
          if (!ALLOWED_MIME_TYPES.has(mimeType)) {
            return res.status(400).json({ error: `Unsupported image MIME type: ${mimeType}` });
          }
          if (base64.length > MAX_IMAGE_BASE64_CHARS) {
            return res.status(413).json({ error: 'Image payload exceeds 10MB limit.' });
          }
          parts.push({ inlineData: { mimeType, data: base64 } });
        }

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: { parts },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              required: [
                'plantIdentified',
                'primaryIssue',
                'category',
                'severity',
                'confidence',
                'visibleEvidence',
                'otherPlausibleCauses',
                'immediateActions',
                'treatmentRecommendations',
                'preventionAdvice',
                'monitoringGuidance',
                'disclaimer',
              ],
              properties: {
                plantIdentified: { type: Type.STRING },
                primaryIssue: { type: Type.STRING },
                category: { type: Type.STRING },
                severity: { type: Type.STRING },
                confidence: { type: Type.STRING },
                visibleEvidence: { type: Type.ARRAY, items: { type: Type.STRING } },
                otherPlausibleCauses: { type: Type.ARRAY, items: { type: Type.STRING } },
                immediateActions: { type: Type.ARRAY, items: { type: Type.STRING } },
                treatmentRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
                preventionAdvice: { type: Type.ARRAY, items: { type: Type.STRING } },
                monitoringGuidance: { type: Type.STRING },
                disclaimer: { type: Type.STRING },
              },
            },
          },
        });

        const parsed = cleanAndParseJson<Record<string, unknown>>(response.text);
        return res.json({ success: true, data: parsed, model: 'gemini-4-hydrogen' });
      }

      if (action === 'care-advice') {
        const plantName = typeof body.plantName === 'string' ? body.plantName.trim() : '';
        if (!plantName) {
          return res.status(400).json({ error: 'Missing plantName for care advisor.' });
        }
        const scientificName = typeof body.scientificName === 'string' ? body.scientificName.trim() : '';
        const location = typeof body.location === 'string' ? body.location.trim() : 'Temperate climate';
        const indoorOutdoor = typeof body.indoorOutdoor === 'string' ? body.indoorOutdoor : 'Outdoor';
        const userNotes = typeof body.userNotes === 'string' ? body.userNotes.trim() : '';
        const weatherContext = body.weatherContext ? JSON.stringify(body.weatherContext) : 'Standard seasonal conditions';

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `You are a professional horticulturist creating a personalized care regimen. Fill in every section and property of the required JSON response schema thoroughly and accurately.
Target Plant: ${plantName}${scientificName ? ` (${scientificName})` : ''}
Environment: ${indoorOutdoor}
Location: ${location}
Current Weather Context: ${weatherContext}
User Notes: ${userNotes || 'None'}`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              required: [
                'plantName',
                'careSummary',
                'watering',
                'sunlight',
                'soil',
                'temperatureAndHumidity',
                'maintenance',
                'seasonalCalendar',
                'commonMistakes',
                'alerts',
              ],
              properties: {
                plantName: { type: Type.STRING },
                careSummary: { type: Type.STRING },
                watering: {
                  type: Type.OBJECT,
                  required: ['frequency', 'guidance', 'weatherAdjustment'],
                  properties: {
                    frequency: { type: Type.STRING },
                    guidance: { type: Type.STRING },
                    weatherAdjustment: { type: Type.STRING },
                  },
                },
                sunlight: {
                  type: Type.OBJECT,
                  required: ['requirement', 'hoursPerDay', 'guidance'],
                  properties: {
                    requirement: { type: Type.STRING },
                    hoursPerDay: { type: Type.STRING },
                    guidance: { type: Type.STRING },
                  },
                },
                soil: {
                  type: Type.OBJECT,
                  required: ['type', 'phRange', 'drainage', 'fertilizer'],
                  properties: {
                    type: { type: Type.STRING },
                    phRange: { type: Type.STRING },
                    drainage: { type: Type.STRING },
                    fertilizer: { type: Type.STRING },
                  },
                },
                temperatureAndHumidity: {
                  type: Type.OBJECT,
                  required: ['idealTempRange', 'frostTolerance', 'humidity'],
                  properties: {
                    idealTempRange: { type: Type.STRING },
                    frostTolerance: { type: Type.STRING },
                    humidity: { type: Type.STRING },
                  },
                },
                maintenance: {
                  type: Type.OBJECT,
                  required: ['pruning', 'repotting', 'growthRate'],
                  properties: {
                    pruning: { type: Type.STRING },
                    repotting: { type: Type.STRING },
                    growthRate: { type: Type.STRING },
                  },
                },
                seasonalCalendar: {
                  type: Type.OBJECT,
                  required: ['spring', 'summer', 'autumn', 'winter'],
                  properties: {
                    spring: { type: Type.STRING },
                    summer: { type: Type.STRING },
                    autumn: { type: Type.STRING },
                    winter: { type: Type.STRING },
                  },
                },
                commonMistakes: { type: Type.ARRAY, items: { type: Type.STRING } },
                alerts: { type: Type.ARRAY, items: { type: Type.STRING } },
              },
            },
          },
        });

        const parsed = cleanAndParseJson<Record<string, unknown>>(response.text);
        return res.json({ success: true, data: parsed, model: 'gemini-4-hydrogen' });
      }

      return res.status(400).json({ error: `Unsupported AI action: '${action}'` });
    } catch (err) {
      return handleGeminiRouteError(res, err, `plant-intelligence:${action}`);
    }
  });

  app.post('/api/ai/tree-diagnosis', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Gemini AI key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI tree diagnosis.',
      });
    }

    const body = req.body as Record<string, unknown>;
    const symptoms = Array.isArray(body?.symptoms) ? body.symptoms.map(String) : [];
    const observations = typeof body?.observations === 'string' ? body.observations.trim() : '';
    const severity = typeof body?.severity === 'string' ? body.severity : 'moderate';
    const speciesName = typeof body?.speciesName === 'string' ? body.speciesName.trim() : 'Unknown species';

    if (symptoms.length === 0 && !observations) {
      return res.status(400).json({ error: 'Please select at least one symptom or provide field observations.' });
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are an expert arborist and plant pathologist evaluating a tree health triage report. Populate every required field cleanly.
Tree Species: ${speciesName}
Observed Severity: ${severity.toUpperCase()}
Observed Symptoms: ${symptoms.length > 0 ? symptoms.join(', ') : 'None selected'}
Field Observations: ${observations || 'None provided'}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            required: [
              'diagnosis',
              'confidence',
              'likely_causes',
              'treatment_steps',
              'preventive_measures',
              'follow_up',
              'disclaimer',
            ],
            properties: {
              diagnosis: { type: Type.STRING },
              confidence: { type: Type.STRING },
              likely_causes: { type: Type.ARRAY, items: { type: Type.STRING } },
              treatment_steps: { type: Type.ARRAY, items: { type: Type.STRING } },
              preventive_measures: { type: Type.ARRAY, items: { type: Type.STRING } },
              follow_up: { type: Type.STRING },
              disclaimer: { type: Type.STRING },
            },
          },
        },
      });

      const parsed = cleanAndParseJson<Record<string, unknown>>(response.text);
      return res.json({
        diagnosis: parsed.diagnosis || 'General canopy stress screening.',
        confidence: parsed.confidence || 'Moderate',
        likely_causes: Array.isArray(parsed.likely_causes) ? parsed.likely_causes : [],
        treatment_steps: Array.isArray(parsed.treatment_steps) ? parsed.treatment_steps : [],
        preventive_measures: Array.isArray(parsed.preventive_measures) ? parsed.preventive_measures : [],
        follow_up: parsed.follow_up || 'Re-inspect canopy and root moisture in 2-4 weeks.',
        disclaimer: parsed.disclaimer || 'AI-generated horticultural assessment. Consult a certified arborist for structural or high-value trees.',
        model: 'gemini-4-hydrogen',
        ai_powered: true,
      });
    } catch (err) {
      return handleGeminiRouteError(res, err, 'tree-diagnosis');
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, HOST, () => {
    console.log(`Greenverse server running at http://${HOST}:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start Greenverse server:', err);
  process.exit(1);
});
