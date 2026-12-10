# Pulso

Sala en vivo para charlas: el público participa desde el celu y todo aparece al instante en la pantalla del presentador.
**Demo en vivo:** https://felipeciccioli.github.io/pulso/

Hecho en el Supabase Builder Day Rosario (10/12/2026). Usa Supabase Postgres + RLS, Realtime (cambios de la base, presence y broadcast) y una función SQL para votos atómicos.

Sin build: HTML + ES modules (supabase-js y qrcode desde jsDelivr).

## Puesta en marcha (5 minutos)

1. Creá un proyecto en [supabase.com](https://supabase.com).
2. **SQL Editor → New query** → pegá `supabase/schema.sql` → **Run**. Después hacé lo mismo con `supabase/002_votes_auth.sql`.
   En **Authentication → Sign In / Providers** activá **Allow anonymous sign-ins**, y en **Rate Limits** subí el límite de usuarios anónimos (todo el público comparte la IP del Wi‑Fi).
3. **Project Settings → API**: copiá `Project URL` y la `anon public` key en `public/config.js`.
4. Levantá el servidor:
   ```bash
   python3 server.py --https
   ```
   Abrí `https://localhost:5173` en la compu (aceptá la advertencia del certificado autofirmado).
5. Tocá **Crear sala**. El QR ya apunta a la IP de tu red local: escanealo con el celu (misma Wi‑Fi), aceptá la advertencia y listo.

> La voz (Web Speech API) solo funciona en contexto seguro (HTTPS). Por `http://` el botón de voz se oculta y queda el campo de texto.
> Funciona en Chrome Android y Safari iOS ≥ 14.5. Firefox no la soporta → solo texto.

## Deploy (HTTPS real, sin advertencias)

- **GitHub Pages** (lo que usa la demo): `./deploy.sh` publica `public/` en la rama `gh-pages`. La app detecta que vive en `/pulso/`.

- **Netlify**: arrastrá la carpeta `public/` a app.netlify.com/drop (ya incluye `_redirects`).
- **Vercel**: `vercel` desde la raíz (usa `vercel.json`, sirve `public/`).

## Rutas

| Ruta | Qué es |
|---|---|
| `/` | Crear sala (o entrar con un código) |
| `/host/:code` | Pantalla grande: QR, conectados, feed por votos, reacciones, destacar |
| `/join/:code` | Celu: reacciones, pregunta por texto o voz, votar 👍 |

## Subtítulos en vivo

- En la pantalla grande, tocá **💬 Activar subtítulos** (o la tecla **C**). La compu del presentador escucha su micrófono (Chrome, es-AR) y transcribe.
- El texto aparece en una franja abajo de la pantalla grande y en los celus, en **💬 Subtítulos en vivo**, con letra ajustable (A− / A+).
- Viaja por Realtime *broadcast*: no se guarda en la base. Un celu que entra tarde recibe las últimas ~15 frases.
- Chrome corta el reconocimiento cada tanto; Pulso lo reinicia solo.
- Usá un micrófono decente cerca del presentador: la calidad depende mucho de eso.

## La idea

> A veces la sala está tan apagada que hay que tomarle el pulso para saber si el público sigue ahí.

**Pulso hace accesibles las conferencias: que las buenas ideas viajen sin fronteras.** Para quien no oye (subtítulos en vivo, intérprete de LSA), para quien no ve (lectura en voz alta, lectores de pantalla, letra grande y alto contraste) y para quien no puede escribir (preguntas por voz).

## ♿ Modo accesible (celu)

- 🔊 **Leer en voz alta** las preguntas nuevas y la destacada (Web Speech Synthesis, es-AR), y opcionalmente 💬 **los subtítulos**.
- 🔠 **Letra grande** y ◐ **alto contraste** (blanco sobre negro puro, bordes marcados).
- Avisos `aria-live` para VoiceOver y TalkBack, foco visible y opciones como `role="switch"`.
- 📳 Vibración cuando el presentador destaca una pregunta.
- Las preferencias quedan guardadas en el celu.

## Accesibilidad: intérprete de LSA

- En la pantalla grande, **🤟 Intérprete LSA** (o la tecla **I**) abre una cámara y muestra al intérprete de lengua de señas argentina en un recuadro fijo, por encima de los subtítulos y de las preguntas destacadas.
- Si hay más de una cámara (por ejemplo, una webcam externa apuntando al intérprete), se elige desde el recuadro. El botón ⤢ cambia el tamaño.
- La imagen no se recorta (`object-fit: contain`) para que siempre se vean las manos y la cara.
- Subtítulos + intérprete cubren a personas sordas que leen y a las que usan LSA.

### Próximo paso: avatar de LSA

Un avatar que traduzca a LSA **no** es pasar texto palabra por palabra: la LSA tiene gramática propia y no hay hoy un avatar de LSA listo para integrar (los que existen son de Libras o ASL). Lo encararíamos junto a intérpretes y a la Confederación Argentina de Sordos (CAS), y mientras tanto Pulso prioriza intérpretes humanos.

## 💡 Show de luces

Inspirado en CrowdScreen / Live Light: en la pantalla grande, **💡 Show de luces** convierte cada celu del público en un píxel de un show sincronizado. Efectos: ❤️ Latido, 🌈 Arcoíris, 🌊 Ola (recorre la sala de izquierda a derecha según el lado que eligió cada persona) y 🎉 Fiesta.

- Va todo por Realtime broadcast: el host manda solo `{modo, inicio, hora}` y cada celu calcula su color con el reloj corregido, sin mensajes por cuadro.
- Pantalla completa y Wake Lock para que la pantalla no se apague.
- **Sin estrobo**: ningún efecto cambia más de 2 veces por segundo, por personas fotosensibles.

## 📳 ¡Agitá el celu! y combos

- **📳 ¡Agitá el celu!**: un desafío de 15 s. Los celus mandan su "energía" (sensor de movimiento, o toques si no hay sensor) por Realtime broadcast y la pantalla grande llena un medidor gigante hasta **¡SALA DESATADA!**. La meta escala con la cantidad de conectados.
- **Combos**: 5 o más reacciones en 4 s muestran `COMBO xN`; con 40 se activa el **MODO FUEGO**.

## ⚡ Panel de Supabase Realtime

La pantalla grande muestra la latencia real de Realtime (un canal propio que mide la ida y vuelta por el servidor), los eventos recibidos y el ritmo por segundo.

## Cierre de la charla

En la pantalla grande, **🏁 Cerrar charla** muestra el resumen: pico de conectados, preguntas (y cuántas por voz), votos, reacciones por emoji y las 3 preguntas más votadas. Los celus reciben el mismo resumen por Realtime broadcast con un "¡Gracias por participar!". Además se genera una imagen del resumen, se sube a **Supabase Storage** (bucket `summaries`, migración `supabase/003_storage.sql`) y cada persona se la lleva con un QR en la pantalla o un botón en el celu.

## Seguridad (RLS)

- `anon` puede **leer** e **insertar** en `rooms`, `questions`, `reactions` (solo las columnas necesarias).
- En `questions` solo se puede **actualizar** `highlighted`. El contador `votes` lo mantiene la base con un trigger.
- **Votos con Supabase Auth anónimo:** cada celu recibe un usuario anónimo sin login visible. La tabla `votes` tiene clave primaria `(question_id, user_id)` y RLS `user_id = auth.uid()`: la base rechaza el segundo voto aunque borres el `localStorage`.
- `vote_question(qid)` inserta el voto y devuelve el total; un voto repetido devuelve `already_voted`.

## Próximos pasos: 🤖 agente moderador

Un agente que modera la sala en vivo, corriendo en una **Supabase Edge Function** (la API key del modelo como secreto de la función, nunca en el cliente):

- **Junta preguntas repetidas**: embeddings con `gte-small` (incluido en Edge Functions) + **pgvector**; si dos preguntas dicen lo mismo, se fusionan y se suman los votos.
- **Le sopla al presentador** qué responder primero, combinando votos, el tema de la charla (los subtítulos) y las reacciones de la sala.
- **Resumen inteligente al cierre**: temas principales, preguntas sin responder y ánimo de la sala, guardado en Storage para cada asistente.
- **Lectura fácil**: reescribe los subtítulos en lenguaje simple para personas con discapacidad intelectual o que están aprendiendo español.
- **Avatar de LSA**: diseñado junto a intérpretes y a la Confederación Argentina de Sordos (CAS), no traducción palabra por palabra.
