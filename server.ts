import express from "express";
import path from "path";
import { GoogleGenAI, Type } from "@google/genai";

// Read .env (see .env.example). Variables that are already set win.
try {
  process.loadEnvFile();
} catch (err: any) {
  if (err?.code !== "ENOENT") console.warn("Could not read .env:", err?.message || err);
}

async function startServer() {
  const app = express();
  // The build fixes this to "production", so a plain "npm start" never shows stack traces
  app.set("env", process.env.NODE_ENV || "development");

  // PORT moves the server to another port. Cloud Run sets K_SERVICE and a PORT of its own. There the port
  // stays 3000, as it always was, so that a copy hosted from Google AI Studio keeps working.
  const PORT = (!process.env.K_SERVICE && Number(process.env.PORT)) || 3000;

  // Support large base64 image payloads from camera scans
  app.use(express.json({ limit: "25mb" }));
  app.use(express.urlencoded({ extended: true, limit: "25mb" }));

  // Errors that are worth retrying: rate limits, overload and server-side 5xx responses
  const isTransientAiError = (err: any): boolean => {
    if (!err) return false;
    const status = Number(err.status ?? err.code);
    if (status === 429 || status === 500 || status === 503 || status === 504) return true;
    return /overloaded|high demand|unavailable|rate limit|try again later/i.test(String(err.message || ""));
  };

  // Lazy initialization of Gemini client
  let aiClient: GoogleGenAI | null = null;
  const getAiClient = () => {
    if (!aiClient) {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        throw new Error("GEMINI_API_KEY environment variable is not set.");
      }
      aiClient = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
    }
    return aiClient;
  };

  // Health check endpoint
  app.get("/api/health", (req, res) => {
    res.json({
      status: "ok",
      hasKey: !!process.env.GEMINI_API_KEY,
      timestamp: new Date().toISOString(),
    });
  });

  // Server-side robust Reverse Geocoding API (eliminates client CORS, User-Agent restrictions, and rate limits)
  const serverGeocodeCache = new Map<string, string>();

  app.get("/api/reverse-geocode", async (req, res) => {
    const lat = parseFloat(req.query.lat as string);
    const lon = parseFloat(req.query.lon as string);

    if (isNaN(lat) || isNaN(lon) || (lat === 0 && lon === 0)) {
      return res.status(400).json({ error: "Missing or invalid lat/lon parameters" });
    }

    const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
    if (serverGeocodeCache.has(cacheKey)) {
      return res.json({ address: serverGeocodeCache.get(cacheKey) });
    }

    // Provider 1: ArcGIS World Geocoding Service (high-accuracy street and rooftop addresses)
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);

      const arcRes = await fetch(
        `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?location=${lon},${lat}&f=json`,
        { signal: controller.signal }
      );
      clearTimeout(timeoutId);

      if (arcRes.ok) {
        const arcData = await arcRes.json();
        const a = arcData?.address;
        if (a) {
          const street = a.Address || '';
          const neighborhood = a.Neighborhood || a.District || a.City || '';
          const state = a.RegionAbbr || (a.Region ? a.Region.substring(0, 3).toUpperCase() : '');

          let formatted = '';
          if (street && neighborhood) {
            formatted = state ? `${street}, ${neighborhood} ${state}` : `${street}, ${neighborhood}`;
          } else if (a.Match_addr) {
            const parts = a.Match_addr.split(',').map((p: string) => p.trim());
            formatted = parts.length >= 2 ? `${parts[0]}, ${parts[1]}` : a.Match_addr;
          } else if (street) {
            formatted = state ? `${street}, ${state}` : street;
          }

          if (formatted) {
            serverGeocodeCache.set(cacheKey, formatted);
            return res.json({ address: formatted, provider: 'arcgis' });
          }
        }
      }
    } catch (arcErr) {
      console.warn("ArcGIS reverse geocode error:", arcErr);
    }

    // Provider 2: OpenStreetMap Nominatim (zoom=18 for exact street address)
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);

      const response = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1`,
        {
          signal: controller.signal,
          headers: {
            "User-Agent": "EasyLog-FleetTracker/1.0 (contact: support@easylog.app)",
            "Accept": "application/json",
            "Accept-Language": "en"
          }
        }
      );
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = await response.json();
        const addr = data.address;
        let formatted = '';

        if (addr) {
          const houseNumber = addr.house_number || '';
          const road = addr.road || addr.street || addr.residential || addr.pedestrian || addr.highway || '';
          const streetPart = houseNumber && road ? `${houseNumber} ${road}` : (road || houseNumber);
          const suburbOrCity = addr.suburb || addr.neighbourhood || addr.city_district || addr.town || addr.village || addr.city || addr.municipality || '';
          const state = addr.state_code || (addr.state ? addr.state.substring(0, 3).toUpperCase() : '');

          if (streetPart && suburbOrCity) {
            formatted = state ? `${streetPart}, ${suburbOrCity} ${state}` : `${streetPart}, ${suburbOrCity}`;
          } else if (streetPart) {
            formatted = state ? `${streetPart}, ${state}` : streetPart;
          } else if (suburbOrCity) {
            formatted = state ? `${suburbOrCity}, ${state}` : suburbOrCity;
          }
        }

        if (!formatted && data.display_name) {
          const parts = data.display_name.split(',').map((p: string) => p.trim());
          if (parts.length >= 3) {
            formatted = `${parts[0]} ${parts[1]}, ${parts[2]}`;
          } else {
            formatted = parts.slice(0, 2).join(', ');
          }
        }

        if (formatted) {
          serverGeocodeCache.set(cacheKey, formatted);
          return res.json({ address: formatted, provider: 'nominatim' });
        }
      }
    } catch (nomErr) {
      console.warn("Nominatim reverse geocode error:", nomErr);
    }

    // Provider 2: Photon OSM Geocoder (Fast street-level reverse geocoding)
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2500);

      const photonRes = await fetch(
        `https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}`,
        { signal: controller.signal }
      );
      clearTimeout(timeoutId);

      if (photonRes.ok) {
        const pData = await photonRes.json();
        const feature = pData?.features?.[0]?.properties;
        if (feature) {
          const hNumber = feature.housenumber || '';
          const street = feature.street || feature.name || '';
          const streetPart = hNumber && street ? `${hNumber} ${street}` : (street || hNumber);
          const cityOrDistrict = feature.district || feature.locality || feature.city || '';
          const state = feature.state ? feature.state.substring(0, 3).toUpperCase() : '';

          let formatted = '';
          if (streetPart && cityOrDistrict) {
            formatted = state ? `${streetPart}, ${cityOrDistrict} ${state}` : `${streetPart}, ${cityOrDistrict}`;
          } else if (streetPart) {
            formatted = streetPart;
          }

          if (formatted) {
            serverGeocodeCache.set(cacheKey, formatted);
            return res.json({ address: formatted, provider: 'photon' });
          }
        }
      }
    } catch (photonErr) {
      console.warn("Photon geocoder error:", photonErr);
    }

    // Provider 3: BigDataCloud free client-side reverse geocoding API fallback
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);

      const bdcResponse = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`,
        { signal: controller.signal }
      );
      clearTimeout(timeoutId);

      if (bdcResponse.ok) {
        const bdc = await bdcResponse.json();
        const locality = bdc.locality || bdc.city || '';
        const principalSubdiv = bdc.principalSubdivision ? bdc.principalSubdivision.substring(0, 3).toUpperCase() : '';
        
        // Find road from informative or administrative layers
        const roadInfo = bdc.localityInfo?.informative?.find(
          (item: any) => item.description?.toLowerCase().includes('road') || item.description?.toLowerCase().includes('street')
        )?.name || '';

        const street = roadInfo || (bdc.localityInfo?.administrative?.find((item: any) => item.order >= 8)?.name || '');

        let formatted = '';
        if (street && locality && street.toLowerCase() !== locality.toLowerCase()) {
          formatted = principalSubdiv ? `${street}, ${locality} ${principalSubdiv}` : `${street}, ${locality}`;
        } else if (locality) {
          formatted = principalSubdiv ? `${locality}, ${principalSubdiv}` : locality;
        } else if (bdc.countryName) {
          formatted = `${lat.toFixed(4)}°, ${lon.toFixed(4)}° (${bdc.countryName})`;
        }

        if (formatted) {
          if (!formatted.includes('°')) serverGeocodeCache.set(cacheKey, formatted);
          return res.json({ address: formatted, provider: 'bigdatacloud' });
        }
      }
    } catch (bdcErr) {
      console.warn("BigDataCloud fallback error:", bdcErr);
    }

    // Final fallback. Not cached, so the next request asks the address services again.
    const fallbackCoord = `${lat.toFixed(4)}°, ${lon.toFixed(4)}°`;
    return res.json({ address: fallbackCoord, provider: 'coordinates' });
  });

  // Forward Geocoding API (Search address to get coordinates)
  app.get("/api/geocode", async (req, res) => {
    const q = (req.query.q as string || '').trim();
    if (!q) {
      return res.status(400).json({ error: "Missing search query parameter 'q'" });
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4500);

      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(q)}&limit=5&addressdetails=1`,
        {
          signal: controller.signal,
          headers: {
            "User-Agent": "EasyLog-FleetTracker/1.0 (contact: support@easylog.app)",
            "Accept": "application/json",
            "Accept-Language": "en"
          }
        }
      );
      clearTimeout(timeoutId);

      if (response.ok) {
        const data = await response.json();
        const results = (Array.isArray(data) ? data : []).map((item: any) => {
          const addr = item.address || {};
          const houseNumber = addr.house_number || '';
          const road = addr.road || addr.street || addr.pedestrian || addr.suburb || '';
          const streetPart = houseNumber && road ? `${houseNumber} ${road}` : road;
          const suburbOrCity = addr.suburb || addr.city || addr.town || addr.village || '';
          const state = addr.state ? addr.state.substring(0, 3).toUpperCase() : '';
          
          let formatted = '';
          if (streetPart && suburbOrCity) {
            formatted = `${streetPart}, ${suburbOrCity}${state ? ', ' + state : ''}`;
          } else {
            formatted = item.display_name.split(',').slice(0, 3).join(',').trim();
          }

          return {
            displayName: formatted,
            fullAddress: item.display_name,
            lat: parseFloat(item.lat),
            lon: parseFloat(item.lon)
          };
        });

        return res.json({ results });
      }
    } catch (err) {
      console.warn("Forward geocoding error:", err);
    }

    return res.json({ results: [] });
  });

  // Odometer Image Analysis API
  app.post("/api/analyze-odometer", async (req, res) => {
    try {
      const { image } = req.body ?? {};
      if (!image || typeof image !== "string") {
        return res.status(400).json({ error: "Missing image data. Please provide a photo." });
      }

      // Extract mime type and clean base64 string
      const mimeMatch = image.match(/^data:(image\/[a-zA-Z0-9.+_-]+);base64,/);
      const mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
      const cleanBase64 = image.replace(/^data:image\/[a-zA-Z0-9.+_-]+;base64,/, "");

      if (!cleanBase64) {
        return res.status(400).json({ error: "Invalid image format." });
      }

      const ai = getAiClient();

      const promptText = `You are an expert vehicle odometer and instrument cluster reader.
Analyze this photo of a car/vehicle dashboard or instrument cluster.
Locate the primary odometer display that shows the total cumulative distance/mileage of the vehicle.
Rules:
1. Distinguish between the total odometer (often marked 'ODO', 'km', 'mi', or located near speedometer) and trip odometers (often marked 'TRIP A', 'TRIP B', 'Trip 1', or smaller numbers). Always prioritize the main total odometer.
2. Return ONLY the numeric value as an integer in 'mileage'. If decimal tenths are shown (e.g. on analog rollers with a white-on-black wheel or digital single decimal point), disregard tenths or round to the nearest whole integer.
3. If the reading is clearly visible, return it in 'mileage' (e.g. 142580).
4. If no odometer or numbers can be identified in the image, set 'mileage' to 0.`;

      const contents = {
        parts: [
          {
            inlineData: {
              mimeType,
              data: cleanBase64,
            },
          },
          {
            text: promptText,
          },
        ],
      };

      const config = {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            mileage: {
              type: Type.INTEGER,
              description: "The total cumulative odometer integer reading. 0 if unreadable.",
            },
            confidence: {
              type: Type.STRING,
              description: "High, Medium, or Low",
            },
            unit: {
              type: Type.STRING,
              description: "km or mi, if discernible",
            },
          },
          required: ["mileage"],
        },
      };

      // Try primary model (gemini-3.8-flash) first, then fall back to gemini-flash-latest.
      // Transient failures (rate limit, overload, 5xx) are retried with a short backoff before moving on.
      const candidateModels = ["gemini-3.8-flash", "gemini-flash-latest"];
      const maxAttemptsPerModel = 2;
      let responseText: string | undefined;
      let lastError: any = null;

      for (const modelName of candidateModels) {
        for (let attempt = 1; attempt <= maxAttemptsPerModel && !responseText; attempt++) {
          try {
            const response = await ai.models.generateContent({
              model: modelName,
              contents,
              config,
            });
            if (response?.text?.trim()) {
              responseText = response.text;
            } else {
              lastError = new Error(`Empty response from ${modelName}`);
            }
          } catch (err: any) {
            lastError = err;
            console.warn(`Model ${modelName} attempt ${attempt} failed:`, err?.message || err);
            if (!isTransientAiError(err)) break; // Permanent error: try the next model
          }
          if (!responseText && attempt < maxAttemptsPerModel) {
            await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
          }
        }
        if (responseText) break;
      }

      if (!responseText) {
        const transient = isTransientAiError(lastError);
        const error: any = lastError || new Error("AI service temporarily unavailable. Please retry.");
        error.transient = transient;
        throw error;
      }

      let parsed: { mileage?: unknown; confidence?: string; unit?: string };
      try {
        parsed = JSON.parse(responseText.trim());
      } catch {
        throw Object.assign(new Error("AI returned an unreadable response. Please retry."), { transient: true });
      }

      const rawMileage = typeof parsed.mileage === "number" ? parsed.mileage : Number(parsed.mileage);
      const mileage = Number.isFinite(rawMileage) && rawMileage > 0 ? Math.round(rawMileage) : 0;

      return res.json({
        success: mileage > 0,
        mileage: mileage > 0 ? mileage : null,
        confidence: parsed.confidence || "Medium",
        unit: parsed.unit || null,
      });
    } catch (err: any) {
      console.error("Error analyzing odometer image:", err);
      let errorMessage = "Failed to analyze image. Please retry or enter reading manually.";
      if (err?.message) {
        try {
          const parsedErr = JSON.parse(err.message);
          if (parsedErr?.error?.message) {
            errorMessage = parsedErr.error.message;
          }
        } catch {
          errorMessage = err.message;
        }
      }
      // 503 tells the client the failure is temporary and a retry is worthwhile
      return res.status(err?.transient ? 503 : 500).json({ error: errorMessage });
    }
  });

  // AI Predictive Tagging & Classification API
  app.post("/api/predict-trip-tag", async (req, res) => {
    try {
      const {
        startAddress = "",
        endAddress = "",
        distance = 0,
        startTime = new Date().toISOString(),
        localTime = "",
        vehicle = "",
        notes = "",
        recentTrips = []
      } = req.body ?? {};

      const ai = getAiClient();

      // Only the app knows the driver's time zone, so it sends the day and time as the driver saw them.
      // Copies of the app that are too old to send it get the time in GMT, marked as such.
      const dayAndTime = localTime || new Date(startTime).toUTCString();

      const promptText = `You are an intelligent vehicle mileage classification and tax logbook compliance assistant.
Analyze this trip's details and predict whether it was for 'work' (business purpose) or 'personal' use, suggest the most likely client or project name, tax category, and concise reason.

CURRENT TRIP DETAILS:
- Day & Time: ${dayAndTime}
- Start Location / Address: ${startAddress || 'Unknown start'}
- Destination / End Location: ${endAddress || 'Unknown destination'}
- Distance: ${distance} units
- Vehicle: ${vehicle || 'Default vehicle'}
- User's Draft Notes: ${notes || 'None'}

USER'S PAST TRIP PATTERNS (for context):
${JSON.stringify(recentTrips.slice(0, 10), null, 2)}

CLASSIFICATION RULES:
1. Trips between 7:30 AM and 6:30 PM on Monday-Friday that travel to commercial addresses, offices, job sites, suppliers (e.g. hardware, electrical, distribution), or client locations are likely 'work'.
2. Weekend trips, evening trips, and travel to supermarkets, gyms, entertainment, or purely residential addresses are likely 'personal', unless explicitly tagged as work in past patterns.
3. If past trips to similar destinations or addresses have a known client name or notes, reuse that client name with high confidence.
4. Provide a confidence score between 0.50 and 0.99.
5. Provide a short, practical 1-sentence explanation of why this was predicted.`;

      const config = {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            predictedTripType: {
              type: Type.STRING,
              description: "Must be 'work' or 'personal'",
            },
            confidence: {
              type: Type.NUMBER,
              description: "Confidence from 0.50 to 0.99",
            },
            predictedClient: {
              type: Type.STRING,
              description: "Predicted client or company name, or empty string",
            },
            predictedCategory: {
              type: Type.STRING,
              description: "e.g. Client Meeting, Site Visit, Supplier Pickup, Commute, Personal Errand",
            },
            predictedReason: {
              type: Type.STRING,
              description: "Short suggested logbook reason for tax records",
            },
            tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Suggested tags e.g. ['Client Visit', 'Billable']",
            },
            explanation: {
              type: Type.STRING,
              description: "Brief explanation of prediction",
            },
          },
          required: [
            "predictedTripType",
            "confidence",
            "predictedClient",
            "predictedCategory",
            "predictedReason",
            "tags",
            "explanation"
          ],
        },
      };

      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash",
        contents: promptText,
        config,
      });

      if (!response?.text) {
        throw new Error("No response from AI model");
      }

      const parsed = JSON.parse(response.text.trim());
      return res.json({
        success: true,
        prediction: {
          predictedTripType: parsed.predictedTripType === 'personal' ? 'personal' : 'work',
          confidence: Math.round((parsed.confidence || 0.85) * 100),
          predictedClient: parsed.predictedClient || '',
          predictedCategory: parsed.predictedCategory || (parsed.predictedTripType === 'personal' ? 'Personal' : 'General Business'),
          predictedReason: parsed.predictedReason || (parsed.predictedTripType === 'personal' ? 'Personal trip' : 'Business travel'),
          tags: Array.isArray(parsed.tags) ? parsed.tags : ['Auto-Tagged'],
          explanation: parsed.explanation || 'Predicted based on route and time of day.'
        }
      });
    } catch (err: any) {
      console.warn("Predictive tagging error:", err?.message || err);
      // The app then uses its own rules, which know the driver's time zone, weekends and earlier trips
      return res.status(503).json({ error: "Prediction unavailable" });
    }
  });

  // Serve frontend: Vite middleware in development, compiled dist in production
  if (process.env.NODE_ENV !== "production") {
    // Loaded only here: an install with production packages does not have vite
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    // Express 5 wildcard routing
    app.get("*all", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", (err) => {
    if (err) {
      console.error(`Could not listen on port ${PORT}: ${err.message}`);
      process.exit(1);
    }
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
