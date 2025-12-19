import { GoogleGenAI } from "@google/genai";

const apiKey = process.env.API_KEY || '';

const ai = new GoogleGenAI({ apiKey });

export const transcribeAudio = async (audioBlob: Blob): Promise<string> => {
  try {
    // Convert Blob to Base64
    const base64Audio = await blobToBase64(audioBlob);

    // Using gemini-2.0-flash-exp for robust multimodal capability
    const modelId = 'gemini-2.0-flash-exp';

    const systemInstruction = `
      Eres un asistente experto en transcripción de entrevistas y reuniones.
      
      OBJETIVO:
      Transcribir la reunión diferenciando claramente a los participantes con los siguientes roles:
      1. **[Evaluador]**: Es la persona que está grabando (Anfitrión).
      2. **[Entrevistado]**: Es la persona que está en la videollamada (Invitado).

      CRITERIOS DE IDENTIFICACIÓN (Acoustic Fingerprint):
      - **Identificar al [Evaluador]:** Su voz proviene del micrófono local. Se caracteriza por tener "reverberación de sala", sonido ambiente natural o ruido de fondo de una oficina/casa.
      - **Identificar al [Entrevistado]:** Su voz proviene del audio del sistema (la pestaña del navegador). Se escucha más "digital", procesada por el software de videollamada, o "directa" (sin el ambiente de la habitación donde se graba).

      FORMATO DE SALIDA:
      [MM:SS] [Evaluador]: Texto exacto...
      [MM:SS] [Entrevistado]: Texto exacto...

      CONTEXTO:
      - Idioma: **Español de Chile**.
      - Mantén modismos y el tono de la conversación.
      - Si hay más de un entrevistado, usa [Entrevistado 1], [Entrevistado 2].
    `;

    // Ensure MIME type doesn't contain codecs parameter
    const mimeType = (audioBlob.type || 'audio/webm').split(';')[0];

    const response = await ai.models.generateContent({
      model: modelId,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: mimeType,
              data: base64Audio
            }
          },
          {
            text: "Genera la transcripción identificando a [Evaluador] y [Entrevistado] basándote en la calidad del audio (Local vs Digital)."
          }
        ]
      },
      config: {
        systemInstruction: systemInstruction,
        temperature: 0.2, 
      }
    });

    return response.text || "No se pudo generar la transcripción (Respuesta vacía).";
  } catch (error: any) {
    console.error("Error transcribing audio:", error);
    throw new Error(error.message || "Falló la transcripción con Gemini.");
  }
};

const blobToBase64 = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(blob);
    reader.onloadend = () => {
      const base64String = reader.result as string;
      const base64 = base64String.split(',')[1];
      resolve(base64);
    };
    reader.onerror = reject;
  });
};