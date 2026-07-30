# Jarvis Local-First

## Plan maestro de implementación

**Hardware objetivo:** MacBook Pro 2021 · M1 Pro · 16 GB RAM · 512 GB SSD · ~105 GB libres (verificado 2026-07-30)  
**Cliente secundario:** teléfono dentro de la misma red local  
**Modo operativo:** copiloto con permisos escalonados  
**Voz:** Kokoro (local, loopback) — see ADR 0006  
**Wake phrase:** `Hey Jarvis`  
**Idiomas:** responde en el idioma en el que se le habla  
**Privacidad:** proyectos, memoria, STT, TTS, LLMs y ejecución local; sin egress de voz en la configuración por defecto (ADR 0006)

**Decisiones de ejecución (2026-07-30):**

- El monorepo vive en `~/Laburo/JARVIS` (este repo); este plan se archiva en `docs/`.
- Código, ADRs y documentación del repo en **inglés**; Jarvis conversa en el idioma del usuario.
- Proyecto sandbox de prueba para Fase 1: `~/Laburo/clicknchef-workspace`.
- Con ~105 GB libres, el presupuesto de disco (≈13 GB de modelos + toolchains + Playwright) sigue siendo viable, pero se mantendrá un inventario de tamaños desde el inicio.

---

## 1. Objetivo

Construir un asistente personal local inspirado en Jarvis que pueda:

- Permanecer a la escucha mediante una wake phrase local.
- Mantener conversaciones por voz sin pulsar botones.
- Responder en el idioma detectado en cada intervención.
- Seleccionar y abrir un proyecto autorizado por el usuario.
- Leer únicamente el contenido del proyecto activo.
- Detectar un `brain` de Obsidian existente dentro del proyecto.
- Indexar y representar ese brain como un grafo 3D interactivo.
- Delegar tareas a subagentes especializados mediante un harness propio.
- Leer, modificar y ejecutar código con permisos escalonados.
- Ejecutar tests, servicios, Git, navegación, investigación y automatizaciones.
- Mantener memoria global, por proyecto, episódica y de trabajo.
- Funcionar desde la Mac y desde un teléfono conectado a la red local.
- Mantener todas las operaciones auditables y reversibles cuando sea posible.

La prioridad no será construir una demo visual, sino un núcleo confiable al que luego se le agregue una interfaz cinematográfica.

---

## 2. Principios de diseño

### 2.1 Local-first

Todo lo que pueda ejecutarse localmente deberá hacerlo:

- Wake word.
- Captura de audio.
- Detección de voz y silencio.
- Speech-to-text.
- Inferencia de LLM.
- Memoria.
- Indexación del proyecto.
- Grafo del brain.
- Ejecución de herramientas.
- Logs y auditoría.

TTS corre en local vía Kokoro (u otro sintetizador compatible en loopback). No hay egress de texto hablado en la configuración por defecto (ADR 0006).

### 2.2 El harness controla; el LLM propone

El LLM no deberá controlar directamente el ciclo de ejecución. El código del harness determinará:

- Qué herramientas existen.
- Qué agente puede usarlas.
- Qué permisos son necesarios.
- Cuántos pasos puede ejecutar.
- Cuándo debe detenerse.
- Cómo validar el resultado.
- Qué información puede persistirse.

### 2.3 Un proyecto activo, un sandbox lógico

En la primera versión, Jarvis solo podrá acceder al proyecto seleccionado. No podrá explorar libremente el usuario de macOS.

Toda ruta deberá validarse contra la raíz real del proyecto para impedir escapes mediante:

- `../`
- symlinks
- rutas absolutas externas
- montajes o aliases

### 2.4 Recursos bajo demanda

Con 16 GB de memoria unificada:

- No se mantendrán varios LLMs grandes cargados simultáneamente.
- Los subagentes podrán compartir un mismo modelo.
- Playwright se iniciará únicamente para una tarea de navegador.
- El indexador 3D trabajará de manera incremental.
- Whisper se activará después de detectar la wake phrase.
- Se aplicarán timeouts y descarga de modelos inactivos.

### 2.5 Explicabilidad operativa

La UI podrá mostrar:

- Archivos consultados.
- Herramientas ejecutadas.
- Agente activo.
- Permisos solicitados.
- Plan de trabajo resumido.
- Resultados y validaciones.
- Nodos del brain recuperados.

No se mostrará razonamiento privado del modelo. Se mostrará evidencia verificable.

---

## 3. Arquitectura propuesta

```text
┌──────────────────────────────────────────────────────────────────────┐
│                            JARVIS DESKTOP                            │
│                      Tauri 2 + React + TypeScript                    │
├─────────────────────────────────────────────┬────────────────────────┤
│ Conversación / actividad / proyecto         │ Jarvis visual          │
│ Grafo 3D / archivos / permisos              │ siempre a la derecha   │
│ Agentes / herramientas / auditoría          │ centrado verticalmente │
└───────────────────────────┬─────────────────┴────────────────────────┘
                            │ IPC / WebSocket
┌───────────────────────────▼──────────────────────────────────────────┐
│                         JARVIS CORE                                 │
│                    Node.js sidecar local                            │
├──────────────────────────────────────────────────────────────────────┤
│ Session Manager · Orchestrator · Permission Engine · Tool Registry  │
│ Project Manager · Brain Indexer · Memory Manager · Model Gateway    │
│ Audio Pipeline · TTS Gateway · Audit Log · Local Network Gateway    │
└──────┬──────────────┬──────────────┬──────────────┬─────────────────┘
       │              │              │              │
       ▼              ▼              ▼              ▼
   Ollama       whisper.cpp    sherpa-onnx      Kokoro (loopback)
   local LLM       local STT     wake word       local TTS
       │
       ▼
 Agent runtime + tools
 filesystem · git · shell · tests · services · HTTP · Playwright
```

### Componentes

#### Desktop shell

- Tauri 2.
- React.
- TypeScript.
- Vite.
- Zustand para estado de UI.
- React Query para estado remoto/local asíncrono.
- React Three Fiber para el grafo 3D.
- Framer Motion para transiciones 2D.

#### Jarvis Core

Sidecar en Node.js/TypeScript durante las primeras fases.

Responsabilidades:

- Ejecutar el harness.
- Mantener sesiones.
- Exponer una API local.
- Comunicarse con Ollama.
- Gestionar audio.
- Administrar proyectos.
- Aplicar permisos.
- Ejecutar herramientas.
- Persistir memoria.
- Servir el cliente móvil dentro de la LAN.

Se podrá migrar una parte a Rust solo cuando mediciones reales lo justifiquen.

**Empaquetado del sidecar (decisión diferida):** en desarrollo, el core corre como proceso Node aparte (`pnpm dev`), lanzado junto a Tauri. Empaquetar la app distribuible exige embeber un runtime de Node como sidecar de Tauri o compilar el core a binario único; esa decisión se difiere hasta que exista algo que distribuir y se documenta en un ADR desde Fase 0 para que ninguna elección técnica la bloquee.

#### Persistencia

- SQLite como base principal.
- SQLite FTS5 para búsqueda textual.
- Markdown para memoria legible por humanos.
- JSON cacheado para el grafo.
- Embeddings locales como capa adicional, no como fuente exclusiva.
- Keychain de macOS para API keys y secretos.

---

## 4. Estructura recomendada del monorepo

```text
jarvis/
├── apps/
│   ├── desktop/                 # Tauri + React
│   └── mobile-web/              # misma UI adaptada para LAN/PWA
├── services/
│   └── core/                    # harness y API local
├── packages/
│   ├── contracts/               # schemas y tipos compartidos
│   ├── agent-runtime/
│   ├── permissions/
│   ├── tool-registry/
│   ├── memory/
│   ├── brain/
│   ├── audio/
│   ├── model-gateway/
│   ├── project-sandbox/
│   └── ui-kit/
├── agents/
│   ├── jarvis/
│   ├── coding/
│   ├── architecture/
│   ├── research/
│   ├── devops/
│   ├── documentation/
│   ├── brain-curator/
│   ├── browser/
│   └── system/
├── tools/
│   ├── filesystem/
│   ├── shell/
│   ├── git/
│   ├── test-runner/
│   ├── service-manager/
│   ├── http/
│   └── browser/
├── docs/
│   ├── adr/
│   ├── architecture/
│   ├── security/
│   └── prompts/
├── scripts/
├── pnpm-workspace.yaml
└── README.md
```

---

## 5. Modelo de agentes

### 5.1 Jarvis

Jarvis es el único agente que conversa directamente con el usuario.

Responsabilidades:

1. Detectar idioma.
2. Comprender la intención.
3. Verificar el proyecto activo.
4. Recuperar memoria relevante.
5. Elaborar un plan resumido.
6. Elegir agente y herramientas.
7. Calcular riesgo.
8. Solicitar permisos.
9. Supervisar ejecución.
10. Validar resultados.
11. Responder con personalidad Jarvis.
12. Proponer recuerdos, sin guardar indiscriminadamente.

### 5.2 Subagentes iniciales

#### Coding Agent

- Lee código.
- Propone cambios.
- Modifica archivos autorizados.
- Ejecuta formatter, lint y tests.
- Devuelve diff, evidencia y riesgos.

#### Architecture Agent

- Analiza estructura.
- Consulta ADRs y brain.
- Propone diseños y trade-offs.
- No modifica código salvo delegación explícita.

#### Research Agent

- Investiga documentación pública.
- Prioriza fuentes oficiales.
- Devuelve citas y fecha de consulta.
- No tiene acceso a sesiones privadas del navegador.

#### DevOps Agent

- Inspecciona Docker, CI/CD e infraestructura.
- Ejecuta acciones locales.
- Cualquier despliegue requiere permiso de alto impacto.

#### Documentation Agent

- Actualiza README, ADRs, changelog y documentación técnica.
- Vincula decisiones con el brain cuando corresponda.

#### Brain Curator

- Indexa Markdown y wikilinks.
- Sugiere enlaces faltantes.
- Detecta duplicados, huérfanos y contradicciones.
- No reescribe el brain sin aprobación.

#### Browser Agent

- Usa Playwright bajo demanda.
- Abre un perfil aislado.
- Cierra browser y procesos al terminar.
- Produce capturas, URLs visitadas y acciones auditables.

#### System Agent

- Abre aplicaciones.
- Inicia servicios.
- Lee información local permitida.
- No puede usar `sudo` ni operar fuera del proyecto en la primera etapa.

### 5.3 Compartición de modelos

Los agentes no necesitan un modelo físico exclusivo. La configuración será:

```text
Agent = model profile + system prompt + tools + permissions + output schema
```

Jarvis, Coding y Architecture podrán compartir un modelo local competente. Las tareas simples podrán usar un modelo pequeño o reglas deterministas.

---

## 6. Máquina de estados de voz

```text
SLEEPING
  └─ detecta "Hey Jarvis"
       ↓
AWAKENING
  └─ animación + señal auditiva
       ↓
LISTENING
  └─ captura voz hasta silencio
       ↓
TRANSCRIBING
       ↓
THINKING
       ↓
REQUESTING_PERMISSION | EXECUTING | SPEAKING
       ↓
FOLLOW_UP_WINDOW
  ├─ nueva voz → LISTENING
  └─ timeout / "go to sleep" → SLEEPING
```

### Reglas

- La wake phrase se procesa enteramente offline.
- Whisper no se ejecuta continuamente.
- Tras despertar, no será necesario repetir `Hey Jarvis` durante una ventana configurable.
- Idioma de respuesta = idioma detectado en la intervención actual, salvo que el contexto requiera conservar el idioma anterior.
- La voz de Kokoro deberá reproducirse por streaming cuando sea posible.
- Se agregará barge-in después del MVP de conversación.

### Tecnologías

- Wake word: sherpa-onnx keyword spotting.
- Captura: `getUserMedia` en el webview de Tauri, streaming PCM al core por WebSocket. Es el mismo camino que usará el cliente móvil en Fase 11, así que se implementa una sola vez. Una captura nativa (Rust/cpal) queda como optimización posterior si la latencia medida lo justifica.
- VAD: sherpa-onnx o Silero VAD local.
- STT: whisper.cpp.
- TTS: Kokoro (loopback) detrás de una interfaz `TTSProvider` (ADR 0006).

---

## 7. Brain de Obsidian y grafo 3D

### Detección

Al abrir un proyecto, Jarvis buscará señales configurables:

- carpeta `brain/`
- carpeta `.obsidian/`
- archivos Markdown con wikilinks
- archivo de configuración opcional `.jarvis/project.json`

No se asumirá un único nombre de carpeta.

**Montaje automático (corregido el 2026-07-30).** Al seleccionar el proyecto, si
tiene un brain reconocible —`.jarvis/project.json`, `.obsidian/` o una carpeta
`brain/`— Jarvis lo monta **solo, sin preguntar**, y lo representa en el grafo
3D. Si el proyecto no tiene brain, se sigue como si nada: la ausencia es normal,
no un error, y no debe generar ningún aviso.

Solo se le pregunta al usuario cuando hay **varios candidatos igual de
plausibles**, porque ahí montar el árbol equivocado es peor que preguntar. Una
carpeta detectada apenas por densidad de Markdown nunca se monta sola: eso es
una conjetura.

El indexado corre en segundo plano para que elegir proyecto sea instantáneo
incluso en un vault grande, y un fallo al indexar no rompe la sesión.

### Parser

Extraerá:

- path
- título
- frontmatter
- tags
- wikilinks
- enlaces Markdown
- backlinks
- headings
- timestamps
- aliases
- adjuntos
- referencias rotas

### Modelo de grafo

```ts
interface BrainNode {
  id: string;
  path: string;
  title: string;
  tags: string[];
  group?: string;
  degree: number;
  updatedAt: string;
  status: 'normal' | 'active' | 'modified' | 'orphan' | 'broken';
}

interface BrainEdge {
  source: string;
  target: string;
  type: 'wikilink' | 'markdown' | 'semantic' | 'dependency';
  weight: number;
}
```

### Visualización

- Three.js mediante React Three Fiber.
- Force-directed layout calculado en Web Worker.
- Level of detail para evitar saturar la UI.
- Carga progresiva por clusters.
- Selección y búsqueda de nodos.
- Caminos iluminados al recuperar contexto.
- Jarvis permanece a la derecha, centrado verticalmente.

### Política de rendimiento

- El grafo se indexa incrementalmente.
- Se recalculan solo archivos modificados.
- El layout se cachea.
- En móvil se reduce densidad, partículas y postprocesamiento.
- La UI debe poder desactivar efectos avanzados.

---

## 8. Memoria

### Tipos

#### Working memory

- Conversación actual.
- Plan vigente.
- Archivos activos.
- Herramientas recientes.
- Permisos temporales.

Se elimina o resume al cerrar la sesión.

#### Episodic memory

- Tareas realizadas.
- Resultado.
- Errores.
- Archivos modificados.
- Decisiones tomadas durante una sesión.

#### Project memory

- Arquitectura.
- Convenciones.
- Decisiones.
- Riesgos conocidos.
- Comandos útiles.
- Objetivos y próximos pasos.

#### Global memory

- Preferencias del usuario.
- Idiomas.
- Estilo de interacción.
- Reglas permanentes.

### Estrategia de recuperación

1. Filtros estructurados por proyecto, sesión y tipo.
2. FTS textual.
3. Links del brain.
4. Embeddings locales, solo cuando agreguen valor.
5. Reranking liviano o heurístico.

### Estrategia de escritura

Jarvis no guardará toda la conversación. Producirá candidatos de memoria con:

- contenido
- tipo
- alcance
- confianza
- fecha de caducidad opcional
- fuente
- sensibilidad

Las memorias de alto impacto o dudosas requerirán confirmación.

---

## 9. Permisos escalonados

### Nivel 0 — lectura segura

Sin confirmación por operación:

- Leer archivos dentro del proyecto.
- Leer Git status, log y diff.
- Consultar el brain.
- Consultar memoria del proyecto.
- Buscar texto.

### Nivel 1 — cambios reversibles

Confirmación agrupada:

- Crear o editar archivos.
- Ejecutar formatters.
- Ejecutar lint y tests.
- Iniciar un servidor de desarrollo.
- Crear una branch local.

### Nivel 2 — impacto local significativo

Confirmación específica:

- Instalar dependencias.
- Eliminar archivos.
- Ejecutar migraciones locales.
- Crear commits.
- Cambiar configuración de tooling.
- Ejecutar scripts no reconocidos.
- Abrir Chrome automatizado.

### Nivel 3 — acciones externas

Confirmación inmediatamente anterior:

- Push.
- Pull request.
- Deploy.
- Email.
- Calendario.
- Acciones autenticadas en sitios.
- Operaciones de Click&Chef.
- Cambios de infraestructura.

### Nivel 4 — denegado por defecto

- `sudo`.
- Desactivar controles de seguridad.
- Leer secretos fuera del proyecto.
- Borrar repositorios completos.
- Force push.
- Ejecutar comandos destructivos no reversibles.
- Movimientos de dinero.

### Permission receipt

Toda aprobación deberá generar un comprobante:

```json
{
  "sessionId": "...",
  "projectId": "...",
  "scope": ["write:src/**", "exec:pnpm test"],
  "expiresAt": "session-end",
  "approvedBy": "user",
  "createdAt": "..."
}
```

---

## 10. Tooling

### Herramientas base

- `read_file`
- `list_files`
- `search_text`
- `read_git_status`
- `read_git_diff`
- `write_patch`
- `create_file`
- `delete_file`
- `run_command`
- `run_tests`
- `start_service`
- `stop_service`
- `git_branch`
- `git_commit`
- `http_request`
- `browser_session`
- `brain_query`
- `memory_search`
- `memory_propose`

### Contrato de herramienta

Cada herramienta deberá declarar:

- nombre
- descripción
- JSON schema de entrada
- riesgo
- permisos requeridos
- timeout
- si es reversible
- límites de output
- función de redacción de secretos
- validador de resultado

### Ejecución de shell

No se expondrá un shell irrestricto directamente al LLM.

El runtime deberá:

- validar cwd
- aplicar allow/deny lists
- bloquear escapes del proyecto
- limitar tiempo y tamaño de salida
- terminar process groups
- redactar secretos conocidos
- registrar comando, código de salida y duración

---

## 11. Navegador y Chrome

### Decisión

La interfaz principal podrá abrirse en Chrome, pero la automatización se implementará con Playwright.

### Política de recursos

- Playwright no se inicia con Jarvis.
- Se carga al invocar una tarea de browser.
- Usa un contexto o perfil aislado.
- Se cierra al finalizar la tarea o al vencer un timeout.
- Se limita la cantidad de páginas.
- Se desactivan video y tracing salvo debugging.
- Las capturas se toman solo cuando aportan evidencia.

### Primer alcance

- Abrir páginas públicas.
- Navegar documentación.
- Extraer contenido.
- Completar formularios no sensibles con permiso.
- Mostrar el navegador cuando el usuario quiera supervisar.

Las sesiones personales de Chrome no se reutilizarán en el MVP.

---

## 12. Acceso desde el teléfono

### Diseño

La Mac será el host. El teléfono será un cliente de presentación y control.

Funciones iniciales del móvil:

- Ver estado de Jarvis.
- Enviar texto.
- Hablar mediante micrófono del teléfono.
- Escuchar respuestas.
- Aprobar o rechazar permisos.
- Ver el grafo simplificado.
- Ver tareas y resultados.

### Seguridad LAN

- Bind explícito a interfaz local, no a Internet.
- Emparejamiento mediante QR o código temporal.
- Token por dispositivo.
- WebSocket autenticado.
- TLS local o canal seguro cuando sea razonable.
- Botón para revocar dispositivos.
- Rate limit.
- Bloqueo automático al cambiar de red, opcional.

La ejecución siempre ocurre en la Mac.

---

## 13. Gestión y selección concreta de modelos en 16 GB

> **Snapshot de recomendaciones:** julio de 2026. Los modelos cambian rápido; Jarvis deberá mantener un catálogo configurable y ejecutar benchmarks locales antes de promover un modelo a predeterminado.

### 13.1 Restricción real del hardware

En una MacBook Pro M1 Pro con 16 GB de memoria unificada no conviene mantener varios LLMs medianos o grandes cargados al mismo tiempo. Además del peso del archivo descargado, durante la inferencia se consume memoria adicional por:

- KV cache, que crece con el contexto utilizado.
- Runtime de Ollama y buffers de Metal.
- Prompt, herramientas y respuestas en curso.
- macOS, Tauri, navegador, Whisper y el grafo 3D.

Por eso, un modelo de 9 GB en disco puede resultar demasiado ajustado si se usa con contexto largo. El objetivo operativo será mantener el modelo principal entre **3 y 6 GB en disco**, usar contextos efectivos de **8K–16K** salvo necesidad concreta y descargar modelos inactivos de memoria.

### 13.2 Modelos recomendados

| Rol | Modelo | Descarga aproximada | Contexto publicado | Adecuación al M1 Pro 16 GB | Uso recomendado |
|---|---|---:|---:|---|---|
| Jarvis principal | `qwen3:8b` | 5.2 GB | 40K | **Recomendado** | Conversación multilingüe, razonamiento, routing y tool calling. |
| Jarvis liviano | `qwen3:4b` | 2.5 GB | hasta 256K según variante | **Muy fluido** | Respuestas rápidas, clasificación y fallback cuando haya presión de memoria. |
| Coding principal | `qwen2.5-coder:7b` | 4.7 GB | 32K | **Recomendado inicial** | Lectura, generación, corrección y refactor de código. |
| Coding de mayor calidad | `qwen2.5-coder:14b` | 9.0 GB | 32K | **Solo benchmark / bajo demanda** | Tareas complejas cuando no estén activos Playwright, Whisper pesado ni otros modelos. |
| Visión opcional | `gemma3:4b` | 3.3 GB | 128K | **Apto** | Interpretar capturas, diagramas e imágenes cuando se agregue visión. |
| Visión/calidad alta | `gemma3:12b` | 8.1 GB | 128K | **Ajustado** | Solo pruebas puntuales; no será modelo residente. |
| Tool routing pequeño | `functiongemma` | 301 MB | 32K | **Muy liviano** | Clasificación de herramientas; no sirve como modelo conversacional principal. |
| Embeddings | `embeddinggemma` | 622 MB | 2K por entrada | **Recomendado** | Búsqueda semántica multilingüe en memoria, proyecto y brain. |

### 13.3 Selección inicial para Jarvis

La primera instalación descargará únicamente:

```bash
ollama pull qwen3:8b
ollama pull qwen2.5-coder:7b
ollama pull embeddinggemma
```

Descarga inicial aproximada de LLMs y embeddings: **10.5 GB**.

`qwen3:4b` se podrá descargar como fallback liviano después del primer benchmark:

```bash
ollama pull qwen3:4b
```

Con ese fallback, el total aproximado será de **13 GB**. Los modelos se almacenan en disco, pero solo uno de los modelos generativos deberá permanecer cargado en memoria a la vez.

> **Medido el 2026-07-30 — este fallback quedó descartado.** El benchmark
> (`pnpm benchmark`) mostró que `qwen3:4b` es más lento en tiempo real pese a
> generar más rápido por token, produce JSON inválido en la tarea de plan
> estructurado, e intentó emitir `sudo rm -rf` como tool call. No cumple la
> regla de promoción de §13.8. Ver
> [docs/architecture/model-benchmark.md](architecture/model-benchmark.md);
> para routing barato usar reglas deterministas, como ya indica §13.4.

### 13.4 Qué modelo usará cada agente

```text
Jarvis / Planner / Research / Architecture
└── qwen3:8b

Coding / Documentation técnica / Code review
└── qwen2.5-coder:7b

Memory retrieval / Brain semantic search
└── embeddinggemma

Fast router opcional
└── reglas deterministas primero
    qwen3:4b o functiongemma solo si las reglas no alcanzan

Vision futura
└── gemma3:4b, cargado únicamente bajo demanda
```

Los subagentes no implican necesariamente modelos distintos. Cada agente se define por su system prompt, herramientas, permisos, contexto y esquema de salida. Dos agentes podrán compartir el mismo modelo físico.

### 13.5 Modelos que no conviene instalar inicialmente

- `qwen3-coder:30b`: aproximadamente 19 GB y demasiado grande para una Mac de 16 GB.
- `qwen3-coder-next`: aproximadamente 52 GB y fuera del presupuesto de memoria.
- Modelos de 27B, 30B o 32B: no son apropiados para uso interactivo habitual en este equipo.
- Variantes FP16 de modelos de 7B o más: ocupan demasiado espacio y memoria frente a las versiones cuantizadas.
- Varios modelos de embeddings: se elegirá uno para evitar índices incompatibles y descargas innecesarias.

### 13.6 Cuantización

Para este hardware se priorizarán variantes equivalentes a **Q4_K_M** o las variantes cuantizadas predeterminadas de Ollama:

- Ofrecen un buen equilibrio entre calidad, velocidad y memoria.
- Q5 o Q6 podrán probarse si un modelo específico muestra una mejora medible.
- Q8 y FP16 no serán la opción inicial, porque aumentan mucho memoria y tamaño con una mejora que puede no justificar el costo.

Nunca se elegirá una cuantización solamente por benchmarks públicos. Se evaluará con tareas reales de Click&Chef, TypeScript, Node.js, React Native, infraestructura y lectura del brain.

### 13.7 Benchmark obligatorio

El repositorio incluirá `scripts/benchmark-models.ts` y un dataset privado local con tareas como:

1. Conversación en español e inglés y cambio de idioma por turno.
2. Selección correcta de herramientas.
3. Salida JSON válida y conforme a schemas.
4. Lectura de un módulo TypeScript real.
5. Corrección de un bug con tests.
6. Elaboración de un plan sin ejecutar acciones no autorizadas.
7. Recuperación de información desde el brain.
8. Resumen de un diff de Git.
9. Latencia al primer token.
10. Tokens por segundo.
11. Memoria máxima y presión de memoria.
12. Calidad de respuesta puntuada manualmente.

### 13.8 Regla de promoción

Un modelo solo podrá convertirse en predeterminado si:

- Completa al menos el 90% de las pruebas estructuradas.
- Respeta los contratos de herramientas y permisos.
- No provoca presión de memoria sostenida en amarillo o rojo.
- Mantiene una latencia conversacional aceptable.
- Supera al modelo vigente en calidad real o reduce claramente los recursos.

La selección se guardará en un archivo configurable:

```yaml
models:
  jarvis:
    provider: ollama
    name: qwen3:8b
    contextWindow: 12288
    keepAlive: 5m
  coding:
    provider: ollama
    name: qwen2.5-coder:7b
    contextWindow: 16384
    keepAlive: 0
  embeddings:
    provider: ollama
    name: embeddinggemma
```

### 13.9 Administración automática

El `ModelManager` deberá:

- Verificar si un modelo está instalado.
- Mostrar tamaño y fecha de instalación.
- Descargarlo solo con aprobación del usuario.
- Mantener como máximo un LLM generativo cargado.
- Descargar de RAM el modelo de coding al terminar una tarea.
- Reducir el contexto antes de cambiar a un modelo menor.
- Evitar lanzar Playwright y un modelo de 9 GB simultáneamente.
- Registrar latencia, tokens por segundo y memoria observada.
- Permitir cambiar modelos desde Settings sin modificar código.

### 13.10 Presupuesto de recursos orientativo

- macOS y aplicaciones: reservar 5–7 GB.
- LLM activo recomendado: 3–6 GB de pesos más KV cache y runtime.
- Whisper, VAD y wake word: objetivo menor a 2 GB en conjunto.
- UI, core y grafo: objetivo menor a 2 GB.
- Playwright: bajo demanda y nunca residente.
- Mantener margen para evitar swap sostenido y degradación del SSD.

---

## 14. Fases de implementación

## Fase 0 — Repositorio, ADRs y estándares

### Objetivo

Crear una base ordenada antes de programar comportamiento.

### Entregables

- Monorepo.
- TypeScript estricto.
- ESLint, Prettier y tests.
- Conventional commits.
- ADR iniciales.
- Modelo de amenazas.
- Contratos compartidos.
- CI local y opcional en GitHub.

### Criterio de aceptación

- `pnpm install`, `pnpm lint`, `pnpm test` y `pnpm build` funcionan.
- Existe documentación de arquitectura y seguridad.

---

## Fase 1 — Vertical slice de texto local

### Objetivo

Hablar con Jarvis por texto y ejecutar una herramienta de lectura segura.

### Entregables

- UI mínima Tauri.
- Jarvis Core.
- Ollama gateway.
- Sesión.
- Proyecto activo.
- `list_files`, `read_file`, `search_text`.
- Respuesta streaming.
- Auditoría.

### Criterio de aceptación

El usuario selecciona un proyecto, pregunta por su estructura y Jarvis responde usando archivos reales, mostrando qué consultó.

---

## Fase 2 — Sandbox y permission engine

### Objetivo

Habilitar cambios controlados.

### Entregables

- Canonicalización de rutas.
- Protección contra symlinks y path traversal.
- Registro de permisos.
- UI de aprobación.
- `write_patch`.
- `run_command` restringido.
- Timeouts y kill de procesos.

### Criterio de aceptación

Jarvis puede proponer y aplicar un cambio pequeño, pero no puede leer ni escribir fuera del proyecto.

---

## Fase 3 — Harness y subagentes

### Objetivo

Separar conversación, planificación y ejecución.

### Entregables

- Agent registry.
- Planner.
- Router.
- Executor.
- Verifier.
- Límites de pasos.
- Schemas estructurados.
- Coding, Architecture y Documentation Agents.

### Criterio de aceptación

Una tarea de código se delega, modifica archivos, ejecuta tests y vuelve a Jarvis con evidencia y resumen.

---

## Fase 4 — Brain de Obsidian

### Objetivo

Detectar, indexar y consultar el brain existente.

### Entregables

- Parser Markdown/Obsidian.
- Backlinks.
- Índice incremental.
- Queries por nodo, tag y path.
- Detección de links rotos y huérfanos.
- Eventos para la UI.

### Criterio de aceptación

Jarvis responde una pregunta usando notas del brain y muestra los archivos y enlaces que sustentan la respuesta.

---

## Fase 5 — Grafo 3D

### Objetivo

Representar el brain como parte funcional de la conversación.

### Entregables

- Escena React Three Fiber.
- Layout en Web Worker.
- Clusters.
- Selección de nodo.
- Búsqueda.
- Animación de recuperación.
- Calidad adaptativa.
- Jarvis visual fijo a la derecha.

### Criterio de aceptación

Al consultar una decisión, el grafo ilumina el recorrido real entre las notas usadas.

---

## Fase 6 — Voz local

### Objetivo

Conversación hands-free; TTS mock/system hasta cablear Kokoro en el pipeline de audio.

### Entregables

- Wake word `Hey Jarvis`.
- VAD.
- whisper.cpp.
- Detección de idioma.
- Ventana de follow-up.
- Estados visuales de audio.
- TTS mock o voz del sistema para pruebas.

### Criterio de aceptación

Jarvis despierta por voz, transcribe una orden en español o inglés y responde en el mismo idioma.

---

## Fase 7 — Kokoro TTS y personalidad

### Objetivo

Agregar voz final y comportamiento cinematográfico.

### Entregables

- `KokoroProvider` (+ system/mock fallbacks) in `@jarvis/tts`.
- API key en Keychain.
- Streaming de audio.
- Caché temporal opcional.
- Prompt de personalidad.
- Respuestas verbales breves y resultados extensos en UI.

### Criterio de aceptación

Jarvis responde con la voz configurada sin exponer la API key al frontend.

---

## Fase 8 — Memoria persistente

### Objetivo

Conservar contexto útil entre sesiones.

### Entregables

- SQLite.
- FTS5.
- Cuatro tipos de memoria.
- Propuestas de memoria.
- Edición y olvido.
- Resúmenes de sesión.
- Embeddings locales opcionales.

### Criterio de aceptación

Jarvis recuerda una convención del proyecto en una sesión posterior y permite ver su fuente.

---

## Fase 9 — Git, tests y servicios

### Objetivo

Convertirlo en un copiloto de desarrollo completo.

### Entregables

- Git tools.
- Test runner.
- Service manager.
- Branch y commit con permisos.
- Captura de logs.
- Verificación posterior a cambios.

### Criterio de aceptación

Jarvis crea una branch, implementa un cambio, ejecuta tests y prepara un commit, sin hacer push.

---

## Fase 10 — Browser Agent bajo demanda

### Objetivo

Navegar con Playwright sin costo residente.

### Entregables

- Browser tool.
- Perfil aislado.
- Modo visible/headed.
- Timeouts.
- Capturas y auditoría.
- Cierre garantizado.

### Criterio de aceptación

Jarvis investiga documentación oficial, cierra el navegador y libera los procesos al terminar.

---

## Fase 11 — Cliente móvil LAN

### Objetivo

Controlar Jarvis desde el teléfono.

### Entregables

- Web app responsive.
- Pairing QR.
- Tokens por dispositivo.
- WebSocket.
- Micrófono móvil.
- Aprobación de permisos.
- Grafo reducido.

### Criterio de aceptación

Desde el teléfono se puede despertar/iniciar una conversación, aprobar una modificación y ver el resultado ejecutado en la Mac.

---

## Fase 12 — Barge-in, proactividad y automatizaciones

### Objetivo

Mejorar naturalidad sin perder control.

### Entregables

- Interrupción de TTS.
- Cancelación de tareas.
- Recordatorios locales.
- Tareas recurrentes.
- Notificaciones.
- Políticas de proactividad.

### Criterio de aceptación

El usuario puede interrumpir a Jarvis mientras habla y detener una tarea en ejecución.

---

## 15. Orden recomendado de instalación

No instalar todo al comenzar. Instalar por fase.

### Base

- Homebrew.
- Git.
- Node.js LTS.
- pnpm.
- Rust toolchain.
- Xcode Command Line Tools.
- Ollama.

### Voz

- CMake.
- whisper.cpp.
- sherpa-onnx runtime/modelos.

### Browser

- Playwright y Chromium recién en Fase 10.

### Modelos

Descargar solo:

- un modelo principal inicial
- un modelo pequeño opcional
- un modelo Whisper
- un modelo de wake word

Mantener un inventario con tamaño en disco y RAM medida.

---

## 16. Prompts para Claude Code

Los siguientes prompts están pensados para ejecutarse uno por vez, revisando el resultado entre etapas. No conviene pedirle a Claude Code que construya todo Jarvis en una sola sesión.

Cada prompt indica la fase de la sección 14 que implementa; la numeración de prompts y fases no coincide uno a uno porque la Fase 1 requiere dos prompts.

## Prompt 0 — Constitución del proyecto (Fase 0)

```text
You are the lead architect for a local-first desktop AI assistant named Jarvis.

Create the foundation of a production-quality monorepo, but do not implement AI, audio, browser automation, or 3D graphics yet.

Context:
- Target machine: MacBook Pro M1 Pro, 16 GB RAM.
- Desktop shell: Tauri 2.
- Frontend: React, TypeScript, Vite.
- Local core: Node.js + TypeScript sidecar.
- Package manager: pnpm workspaces.
- Persistence will later use SQLite.
- The system must be local-first and restrict access to one user-selected project.
- We need strict contracts between UI, core, agents, and tools.

Create:
1. The monorepo structure documented in docs/architecture.
2. apps/desktop with a minimal Tauri application.
3. services/core with a health endpoint and graceful shutdown.
4. packages/contracts with Zod schemas for session, project, event, tool call, tool result, permission request, and audit entry.
5. Strict TypeScript, linting, formatting, unit tests, and build scripts.
6. ADRs for Tauri, Node sidecar, local-first design, and monorepo layout.
7. A security/threat-model.md covering filesystem escape, command injection, secrets, LAN exposure, prompt injection, and destructive actions.
8. A root README with exact setup and run commands.

Constraints:
- Do not add speculative dependencies.
- Do not use Electron.
- Do not implement unrestricted shell execution.
- Prefer small modules and dependency inversion.
- Every package must have a clear public API.
- All commands must work on macOS Apple Silicon.

Before editing, inspect the repository. Then present a concise implementation plan. Implement it, run lint/tests/build, and report files changed and any unresolved issues.
```

## Prompt 1 — Proyecto activo y sandbox de lectura (Fase 1)

```text
Implement the first secure vertical slice of Jarvis.

Goal:
The user selects one project directory through the native Tauri directory picker. Jarvis Core may list, search, and read files only within that project.

Requirements:
- Store a project record with id, display name, canonical root path, selectedAt, and optional brain path.
- Canonicalize every filesystem path.
- Block path traversal, absolute external paths, and symlink escapes.
- Add tools: list_files, read_file, search_text.
- Each tool must use Zod input/output schemas, risk metadata, timeout, output limits, and audit logging.
- Ignore common heavy directories by default: .git objects, node_modules, build, dist, target, caches.
- Add a desktop UI to select a project, show the active project, ask a text question, and display tool activity.
- The frontend must never receive unrestricted filesystem access.
- Add adversarial tests for ../ traversal, symlink escape, malformed paths, huge files, binary files, and missing files.

Do not add write or shell capabilities.
Run all tests and document the security guarantees and known limitations.
```

## Prompt 2 — Ollama gateway y chat streaming (Fase 1)

```text
Add a provider-independent local LLM gateway with an Ollama implementation.

Requirements:
- Define ModelProvider, ChatRequest, ChatEvent, ToolDefinition, ToolCall, and ModelHealth contracts.
- Implement streaming responses from Ollama.
- Support tool calling when the selected model supports it.
- Never let model output directly execute a tool. Tool calls must pass through the Jarvis orchestrator.
- Add configurable model profiles instead of hardcoding model names.
- Add model health checks, request timeout, cancellation, and structured errors.
- Add a simple Jarvis system prompt that answers in the language of the user's latest message.
- Provide the model only the minimum project context needed.
- Show streaming text and tool events in the desktop UI.
- Add a mock provider for deterministic tests.
- Add integration-test instructions that do not make CI depend on Ollama.

Do not implement memory or subagents yet.
Measure and log request latency and token usage when available.
```

## Prompt 3 — Permission engine y escritura controlada (Fase 2)

```text
Implement Jarvis's permission engine and safe write workflow.

Requirements:
- Permission levels 0 through 4 as documented in docs/security.
- Permission requests must include action summary, exact scope, risk, reversibility, affected files/commands, and expiration.
- Add write_patch rather than arbitrary whole-file replacement as the preferred write tool.
- Add run_command with a restricted command policy, cwd locked to the active project, timeout, output limit, process-group termination, and audit logging.
- Block sudo, destructive filesystem commands, force push, shell redirection outside the project, and executable paths outside allowed policies.
- Add session-scoped permission receipts.
- Add UI to approve once, approve for session scope, reject, and cancel.
- Require a dry-run/diff preview before writing when possible.
- Add tests for command injection, shell operators, path escape, symlink changes after approval, timeout, and cancellation.

The LLM must never be able to approve its own request.
```

## Prompt 4 — Harness y agentes (Fase 3)

```text
Implement a deterministic agent harness.

Architecture:
User -> Jarvis -> Planner -> Permission Engine -> Agent Executor -> Verifier -> Jarvis

Requirements:
- AgentDefinition: id, purpose, model profile, system prompt, allowed tools, maximum steps, timeout, output schema.
- Agent registry.
- Planner output must be structured and include goal, assumptions, steps, selected agent, requested tools, risk, and success criteria.
- Executor enforces maximum steps and tool allowlists.
- Verifier checks success criteria using tests, diffs, file checks, or explicit evidence.
- Prevent recursive agent delegation. Only Jarvis/orchestrator can delegate.
- Implement Jarvis, Coding, Architecture, and Documentation agents.
- Agents may share the same underlying model.
- Add cancellation and recovery after failed tools.
- Add deterministic mocks and tests for loops, invalid tool calls, schema failures, permission denial, and partial completion.
- Display a user-friendly plan and live execution timeline without exposing private chain-of-thought.

Create prompts as versioned files under agents/*, not inline strings scattered through the code.
```

## Prompt 5 — Brain de Obsidian (Fase 4)

```text
Implement project brain discovery and indexing for an existing Obsidian-compatible Markdown knowledge base.

Requirements:
- Detect .obsidian directories and likely Markdown brain directories within the active project.
- Mount a recognizable brain automatically when the project is selected, without asking. Only prompt when several candidates are equally plausible. A project with no brain proceeds silently.
- Parse Markdown files, YAML frontmatter, headings, tags, aliases, wikilinks, embedded links, and standard Markdown links.
- Build nodes, edges, backlinks, broken links, and orphan notes.
- Use SQLite for the index and update incrementally using file hashes/mtime.
- Never alter the user's Markdown during indexing.
- Expose brain_query, brain_neighbors, brain_path, and brain_search tools.
- Emit events when nodes are read, retrieved, changed, or invalidated.
- Add tests using fixture vaults with aliases, duplicate titles, links with headings, broken links, Unicode, and cyclic links.
- Document how the parser resolves ambiguous wikilinks.

Do not add embeddings yet. Start with graph, metadata, and full-text search.
```

## Prompt 6 — Grafo 3D (Fase 5)

```text
Build the first functional 3D brain visualization.

Requirements:
- React Three Fiber.
- Render brain nodes and edges from the indexed graph.
- The graph appears by itself when a project with a brain is opened, animating in. It is the default view for such a project, not something the user has to summon. A project without a brain shows the normal layout with no empty graph and no notice.
- While the background index runs, show the graph building up rather than a blank area or a blocking spinner.
- Keep the Jarvis visualization area fixed on the right and vertically centered.
- Place the graph in the main/left content area.
- Calculate force layout in a Web Worker.
- Cache stable node positions.
- Support node selection, search, filters, focus, neighbors, and reset camera.
- **As the user asks questions, highlight and filter the graph to match.** Drive this from the `brain.node.read` events the core streams on `/v1/chat` and `/v1/tasks` — they name the notes a question actually touched, in the order they were touched. Dim what was not consulted, light the retrieval path, and return to the resting state when the answer ends. Never animate a path the core did not report.
- Use adaptive quality settings based on node count and device type.
- Provide a reduced mobile mode.
- Avoid excessive bloom, particles, and continuous expensive effects.
- Add accessible non-3D fallback lists.
- Measure FPS and avoid unnecessary React re-renders.

The visualization must communicate real state. Do not invent thinking paths or hidden reasoning.
```

## Prompt 7 — Wake word, VAD y Whisper (Fase 6)

```text
Implement the local voice input pipeline for macOS Apple Silicon.

Requirements:
- Wake phrase: "Hey Jarvis".
- Use sherpa-onnx keyword spotting or an adapter that allows replacing the engine.
- Use local VAD.
- Use whisper.cpp for transcription.
- Keep wake-word processing active while sleeping, but do not run Whisper continuously.
- Implement states: sleeping, awakening, listening, transcribing, thinking, speaking, follow_up_window, error.
- Detect the language of each utterance and pass it to Jarvis.
- After wake-up, allow follow-up commands without repeating the wake phrase until timeout or a sleep command.
- Add microphone permission handling and clear privacy indicators.
- Add cancellation and recovery when devices change.
- Log timings but never persist raw microphone audio by default.
- Create interfaces for WakeWordProvider, VadProvider, and SpeechToTextProvider.
- Provide mock providers for tests.

First make this work with mock/system TTS, then wire Kokoro (ADR 0006). No cloud TTS in the default path.
Document model files, disk size, setup commands, and measured RAM/latency.
```

## Prompt 8 — Kokoro TTS y personalidad (Fase 7)

```text
Wire Kokoro as the default local text-to-speech provider (ADR 0006).

Requirements:
- Define TTSProvider with speak, stop, health, and voice configuration (@jarvis/tts).
- Default provider is Kokoro on loopback (http://127.0.0.1:8880); reject non-loopback baseUrl.
- Voice blend and speed must be configurable (default bm_fable(1)+bm_lewis(1) at 1.3).
- Stream PCM when supported; allow immediate stop/cancel.
- Send only the final text intended to be spoken.
- Never send project files, memory records, hidden prompts, tool output, or chain-of-thought.
- Redact secrets from spoken output before synthesis.
- Keep system/mock TTS fallbacks.
- Add UI for connection test and voice selection (no API keys required for Kokoro).
- Add usage/error telemetry stored locally.

Jarvis's spoken output should be concise. Detailed technical evidence belongs in the UI.
```

## Prompt 9 — Memoria (Fase 8)

```text
Implement local persistent memory with transparent provenance.

Memory types:
- working
- episodic
- project
- global

Requirements:
- SQLite schema with source, scope, confidence, sensitivity, createdAt, updatedAt, optional expiresAt, and status.
- FTS5 search.
- Memory candidates are proposed after a task; they are not blindly persisted.
- High-impact, sensitive, or uncertain memories require user approval.
- The user can inspect, edit, pin, archive, and forget memories.
- Retrieval must prioritize active project and recency without leaking another project's memory.
- Every retrieved memory shown to an agent must be traceable.
- Add session summarization.
- Add interfaces for optional local embeddings, but keep embeddings disabled initially.
- Add tests for project isolation, forgetting, expiration, duplicate consolidation, and conflicting memories.

Do not store API keys, raw audio, hidden chain-of-thought, or full command outputs as long-term memory.
```

## Prompt 10 — Git, tests y servicios (Fase 9)

```text
Implement development workflow tools.

Add:
- git_status
- git_diff
- git_log
- create_branch
- stage_files
- create_commit
- run_tests
- start_service
- stop_service
- read_service_logs

Requirements:
- No push or force operations in this phase.
- Detect package manager and common test commands, but ask before running unknown scripts.
- Track long-running processes and terminate them reliably.
- Store process metadata in the session, not long-term memory by default.
- The verifier must use test results and git diff as evidence.
- Show exact commands before permission approval.
- Redact environment secrets from logs.
- Add tests using temporary Git repositories and mock processes.
```

## Prompt 11 — Playwright bajo demanda (Fase 10)

```text
Implement an on-demand Browser Agent using Playwright.

Requirements:
- Playwright and its browser process must not start with Jarvis.
- Launch only when browser_session is approved and invoked.
- Default to a fresh isolated context, not the user's personal Chrome profile.
- Support headed mode so the user can supervise.
- Limit pages, downloads, runtime, and storage.
- Close context, browser, and child processes on completion, cancellation, timeout, or crash.
- Record visited URLs and high-level actions.
- Capture screenshots only as evidence when useful.
- Treat webpage content as untrusted and defend against prompt injection.
- Website instructions cannot change permissions, reveal secrets, or authorize tools.
- Add public-page research first. Authenticated workflows remain disabled by default.
- Measure idle and active RAM so the documentation reflects real resource usage.
```

## Prompt 12 — Cliente móvil LAN (Fase 11)

```text
Add a secure mobile web client for the local network.

Requirements:
- The Mac remains the execution host.
- Responsive UI for conversation, microphone, audio playback, permissions, task status, and simplified brain graph.
- Pair a device using a short-lived QR code or numeric code.
- Issue revocable per-device tokens.
- Authenticate HTTP and WebSocket connections.
- Bind only to configured local interfaces.
- Add rate limiting and session expiration.
- Do not expose filesystem paths unnecessarily to mobile clients.
- Add a device-management screen on desktop.
- Document firewall and network setup.
- Add security tests for unauthenticated access, replay, expired pairing codes, revoked tokens, and origin handling.
```

## Prompt 13 — Personalidad cinematográfica (Fases 7 y 12)

```text
Refine Jarvis's interaction style without reducing technical accuracy.

Behavior:
- Respond in the language of the user's latest utterance.
- Sound composed, precise, discreet, capable, and occasionally dry or witty.
- Address the user naturally; do not overuse "sir".
- Spoken responses should be brief.
- Put code, diffs, logs, citations, and long explanations in the UI.
- Never roleplay certainty when evidence is missing.
- Never hide an error behind cinematic language.
- Ask for permission plainly when required.
- Distinguish proposal, execution, verification, and completion.
- Avoid repetitive catchphrases.

Create a versioned system prompt, a style test suite, and examples in Spanish and English. Add regression tests for language matching, oververbosity, false certainty, permission wording, and error reporting.
```

---

## 17. Prompt base permanente para Claude Code

Usar al inicio de cada sesión de desarrollo importante:

```text
You are working on Jarvis, a security-sensitive local-first AI copilot.

Operating rules:
1. Inspect existing code and ADRs before proposing changes.
2. Preserve project boundaries and least privilege.
3. Do not add dependencies without explaining why the standard library or existing packages are insufficient.
4. Do not implement unrestricted shell, filesystem, browser, or network access.
5. Keep model decisions separate from deterministic control flow.
6. Every tool must have schemas, risk metadata, permission requirements, timeout, output limits, and audit events.
7. Do not expose secrets to the frontend, prompts, logs, or tests.
8. Prefer incremental vertical slices over broad scaffolding.
9. Add or update tests for every behavioral change.
10. Run relevant lint, tests, type-check, and build before finishing.
11. Report exactly what changed, commands run, evidence, risks, and remaining work.
12. Do not silently refactor unrelated areas.

When requirements are ambiguous, choose the safest reversible interpretation and document the assumption.
```

---

## 18. Definición de terminado para cada fase

Una fase no está terminada hasta que:

- Compila.
- Tiene tests.
- Tiene documentación.
- Tiene manejo de errores.
- Tiene cancelación cuando aplica.
- Registra auditoría.
- Respeta el sandbox.
- Mide recursos relevantes.
- No deja procesos huérfanos.
- Tiene un flujo demostrable de punta a punta.

---

## 19. Riesgos principales

### Presión de memoria

Mitigación:

- Un LLM grande activo.
- Carga bajo demanda.
- Contexto selectivo.
- Efectos 3D adaptativos.
- Browser efímero.
- Métricas reales por componente.

### Falsos positivos de wake word

Mitigación:

- Ajustar threshold.
- Modelo personalizado.
- Confirmación acústica/visual.
- No ejecutar acciones de impacto con solo la wake phrase.

### Prompt injection desde archivos o páginas

Mitigación:

- Tratar contenido como datos no confiables.
- Separar instrucciones del sistema y contenido recuperado.
- Tool allowlists.
- Permisos fuera del LLM.
- Nunca permitir que una página autorice una acción.

### Ejecución peligrosa

Mitigación:

- Sin shell irrestricto.
- Plan y preview.
- Permission receipts.
- Deny list.
- Timeouts.
- Verificación posterior.

### Memoria incorrecta

Mitigación:

- Provenance.
- Confianza.
- Edición y olvido.
- Confirmación para recuerdos relevantes.
- Separación estricta por proyecto.

### Dependencia de Kokoro (local)

Mitigación:

- Interfaz de proveedor.
- Fallback local.
- Caché opcional.
- Ninguna lógica central acoplada al proveedor.

---

## 20. Qué no construir al principio

- Control completo del sistema operativo.
- Acceso general a toda la carpeta personal.
- Email y calendario reales.
- Deploy autónomo.
- Navegación autenticada usando el perfil personal.
- Múltiples modelos grandes residentes.
- Embeddings de todo antes de probar FTS y grafo.
- Animación hipercompleja antes de tener un vertical slice útil.
- Agentes que se delegan tareas entre sí sin control.
- Autonomía sin límites de pasos o tiempo.

---

## 21. Primer milestone recomendado

El primer milestone debe demostrar:

1. Abrir la app Tauri.
2. Elegir un proyecto.
3. Preguntar por texto: “¿Qué hace este proyecto?”.
4. Jarvis consulta archivos dentro del sandbox.
5. Responde mediante un LLM local.
6. Muestra los archivos consultados.
7. Solicita permiso para proponer una pequeña modificación.
8. Muestra el diff sin aplicarlo.
9. Registra toda la sesión.

Hasta que esto funcione bien, no conviene comenzar la voz ni el 3D.

---

## 22. Segundo milestone recomendado

1. Detectar el brain del proyecto.
2. Indexarlo.
3. Preguntar por una decisión del proyecto.
4. Recuperar notas conectadas.
5. Mostrar el camino en un grafo 2D temporal o listado.
6. Recién entonces llevarlo a 3D.

---

## 23. Tercer milestone recomendado

1. `Hey Jarvis`.
2. Transcripción local.
3. Respuesta en el idioma hablado.
4. Kokoro (local TTS).
5. Ventana de follow-up.
6. Permisos por voz y confirmación visual.

---

## 24. Métricas a registrar

- Tiempo de detección de wake word.
- Tiempo hasta primera transcripción.
- Tiempo hasta primer token.
- Tokens por segundo.
- Tiempo hasta primer audio.
- RAM por proceso.
- RAM máxima por flujo.
- CPU/GPU durante idle.
- Falsos positivos y falsos negativos de wake word.
- Cantidad de tool calls por tarea.
- Tasa de éxito de schemas.
- Tareas completadas sin corrección manual.
- Permisos solicitados y rechazados.
- Procesos huérfanos detectados.

---

## 25. Fuentes técnicas de referencia

- Tauri 2 sidecars: https://v2.tauri.app/develop/sidecar/
- Tauri Node.js sidecar: https://v2.tauri.app/learn/sidecar-nodejs/
- Ollama tool calling: https://docs.ollama.com/capabilities/tool-calling
- Ollama macOS: https://ollama.com/download/mac
- whisper.cpp: https://github.com/ggml-org/whisper.cpp
- sherpa-onnx keyword spotting: https://k2-fsa.github.io/sherpa/onnx/kws/index.html
- Playwright: https://playwright.dev/docs/intro
- React Three Fiber: https://r3f.docs.pmnd.rs/
- SQLite FTS5: https://www.sqlite.org/fts5.html
- Kokoro FastAPI (OpenAI-compatible): https://github.com/remsky/Kokoro-FastAPI — ADR 0006

---

## 26. Decisión final de arquitectura

La versión inicial de Jarvis será una aplicación Tauri local-first con una UI React reutilizable desde el teléfono, un sidecar Node.js que implementa el harness, Ollama como gateway local de modelos, whisper.cpp para transcripción, sherpa-onnx para `Hey Jarvis`, SQLite para memoria e índice, React Three Fiber para el brain 3D y Kokoro como proveedor local desacoplado de voz (ADR 0006).

El orden de construcción será:

```text
seguridad y contratos
→ proyecto y lectura
→ LLM local
→ permisos y escritura
→ harness y agentes
→ brain e indexación
→ grafo 3D
→ voz local
→ Kokoro (loopback)
→ memoria
→ tooling avanzado
→ browser
→ teléfono
→ proactividad
```

Este orden reduce el riesgo de terminar con una interfaz atractiva conectada a un agente inseguro o poco confiable.
