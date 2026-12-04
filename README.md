# PlanP2P

Centro de mando local para operar USDT/VES en Binance P2P, pensado para Banco de Venezuela.

Lee saldos, libro, anuncios e historial; calcula precios, ticket, límites y colchón; muestra la fase y los pasos, y verifica cada cambio contra Binance. No crea ni completa órdenes P2P ni retira fondos.

- React 19 + Vite 8 + Express 5 + TypeScript.
- Un solo proceso Node, con Vite embebido en desarrollo.
- Interfaz web en español, responsive.
- Datos aislados por modo: `data/real` y `data/demo`.
- Node 20 o superior.

## Arranque rápido

```bash
npm install
npm run dev
```

Abrí `http://127.0.0.1:3000`.

Sin claves guardadas, arranca en **Modo Demo** con saldos, anuncios y libro simulados. Para pasar a real: **Conexión API → Modo Real**, cargá la API key y el secret, y guardá.

### Producción local

```bash
npm run build
npm start
```

`start` sirve `dist/` ya compilado. `dev` usa Vite en modo middleware y no necesita build.

### Demo forzada

```bash
npm run demo
```

Ignora las claves guardadas y usa el simulador. Los datos quedan en `data/demo/`.

## Configuración

### Por interfaz

Es el camino normal. En **Conexión API**:

- **API key** y **API secret** de Binance.
- **Apodo público P2P** (nickname): sirve para excluir tus propios anuncios del libro y detectar tu posición.
- **Guardar y probar conexión** valida Spot, Funding, historial C2C y restricciones de la clave.

Las claves se guardan en `data/real/credentials.json` en texto plano, solo en tu disco.

### Por `.env` o `config.json`

El servidor lee `.env` al arrancar. Copiá `.env.example` a `.env`:

```ini
HOST=127.0.0.1
PORT=3000
BINANCE_API_KEY=
BINANCE_API_SECRET=
BINANCE_P2P_NICKNAME=
DEMO=0
```

También acepta `config.json` en la raíz, con las mismas claves que `config.example.json`. El entorno pisa al archivo.

Variables útiles:

| Variable | Uso |
|---|---|
| `HOST` | Interfaz de escucha. Por defecto `127.0.0.1` |
| `PORT` | Puerto. Por defecto `3000` |
| `DEMO=1` | Fuerza modo demo |
| `NODE_ENV=production` | Sirve `dist/` en vez de Vite |

### Permisos de la API

En **Binance → Perfil → API Management**:

- **Enable Reading**: obligatorio.
- **Enable Universal Transfer** o transferencia Spot/Funding: solo si vas a usar el botón de transferencia.
- **Enable Withdrawals**: no hace falta; dejala apagada.
- Si usás restricción por IP, agregá la IP de tu conexión.

La clave se valida contra `/api/v3/account`, Funding, historial C2C y `/sapi/v1/account/apiRestrictions`.

## Qué hace

### Centro de Mando

- **Iniciar flujo y verificaciones**: activa el planificador, arranca la jornada y empieza a iterar.
- **Detener flujo**: vuelve a modo espera; sigue leyendo el mercado sin tocar anuncios.
- **Pausa de emergencia**: detiene el flujo y, si la cuenta lo permite, pasa los anuncios a Offline.
- **Cierre controlado**: termina la jornada en USDT o en VES, pausando la punta que corresponde.
- **Siguiente iteración**: fuerza un tick manual.
- **Intervalo**: segundos entre iteraciones.
- **Tope operativo USDT**: limita el capital de la jornada sin tocar el saldo real.

Fases principales: `ESPERA`, `CONECTAR`, `SIN_MERCADO`, `CREAR_ANUNCIOS`, `VERIFICAR`, `CORREGIR`, `FALTAN_FONDOS`, `ARMAR_COLCHON`, `MOVER_SPOT`, `ARMAR_USDT`, `SIN_MARGEN`, `PAUSADO_RIESGO`, `CERRANDO_USDT`, `CERRANDO_VES`, `CICLO`.

### Libro P2P

- Mejor ask/bid, profundidad y spread por método de pago.
- Filtra anuncios basura: precio anómalo, poca capacidad y tus propios anuncios.
- Posicionamiento de tus anuncios: rank, precio y cuánto te superan.
- Comparativa entre Banco de Venezuela, Pago Móvil, Banesco, Mercantil, Provincial, Bancamiga y mercado general.

### Estrategia

- Perfiles: `optimal_top5`, `aggressive`, `balanced`, `conservative`.
- Ticket, colchón, mínimo, máximo, spread objetivo y comisión con ajuste automático.
- Cada variable tiene lock: al fijarla, el resto se recalcula alrededor.
- Banco operativo fijo o `AUTO_BEST` para elegir el mejor par de punta y contrapunta.
- Proyección por vuelta, cuatro vueltas y diez vueltas.

### Flujo y Analítica

- Equity, P&L, órdenes, volumen, comisión y spread realizado de la jornada.
- Historial de mercado y curvas de margen neto contra objetivo.
- Registro de entradas, salidas y transferencias Spot ↔ Funding.
- Reconciliación manual del saldo VES de BDV; la diferencia queda como flujo externo.

## Anuncios y control

- En cuentas regulares, la lectura de anuncios es por libro público y apodo. El cambio de estado se hace a mano en Binance P2P; el planificador detecta el cambio.
- En cuentas SAPI merchant, puede cambiar el estado de los anuncios por API.
- La transferencia Spot ↔ Funding se ejecuta por API si la clave tiene permiso.
- No publica anuncios, no acepta órdenes, no libera órdenes y no retira.

## Datos

```text
data/
  real/
    credentials.json
    inputs.json
    ledger.json
    session.json
  demo/
    inputs.json
    ledger.json
    session.json
```

`data/`, `.env`, `dist/` y `node_modules/` están en `.gitignore`.

## Scripts

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor con Vite middleware |
| `npm run build` | Compila el cliente a `dist/` |
| `npm start` | Servidor de producción sobre `dist/` |
| `npm run demo` | Fuerza modo demo |
| `npm run lint` | TypeScript sin emitir |
| `npm test` | Tests de estrategia y libro |

## Estructura

```text
server.ts              Express, SSE, API local y arranque
src/
  App.tsx              Shell, navegación y estado global
  components/          Centro de Mando, Libro, Estrategia, Analítica, API
  server/
    binance.ts         Endpoints firmados y libro P2P
    engine.ts          Estado, tick, ledger, jornada, anuncios, transferencias
    strategy.ts        Cálculo de precios, ticket, perfiles y filtros
    env.ts             Carga de .env
    strategy.test.ts   Tests
  shared/types.ts      Contratos compartidos
```

## Licencia

MIT.
