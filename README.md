# PlanP2P

Planificador local para operar USDT/VES en Binance P2P con Banco de Venezuela.

Lee tus saldos, el libro P2P y tus anuncios; calcula el ticket, el colchón, los límites y los precios que más rinden con lo que tenés ahora. No ejecuta nada: te muestra los pasos y verifica cada cambio contra Binance antes de darlo por hecho.

- Un solo proceso Node, sin dependencias.
- Interfaz web en español.
- Funciona en Windows, Linux y macOS con Node 20 o superior.
- Los datos quedan en tu máquina.

## Arranque

```bash
npm start
```

Abrí `http://127.0.0.1:8787`.

La primera vez no hay claves. Entrá a **Claves API y cookie de anuncios**, cargá las credenciales y tocá **Guardar y probar**.

Para probar sin tocar la cuenta real:

```bash
npm run demo
```

El modo demo usa saldos y anuncios simulados, pero lee el libro P2P real. Guarda sus datos aparte, en `data/demo/`, así no contamina la operación real.

## Credenciales

### API de Binance

Creá una clave en **Binance → Perfil → API Management**.

- Habilitá **Enable Reading**.
- No habilites trading, retiros ni transferencias.
- Si usás restricción por IP, agregá la IP pública de tu conexión.

PlanP2P usa estas lecturas firmadas:

| Dato | Endpoint |
|---|---|
| Spot USDT | `GET /api/v3/account` |
| Funding USDT | `POST /sapi/v1/asset/get-funding-asset` |
| Historial P2P | `GET /sapi/v1/c2c/orderMatch/listUserOrderHistory` |

La comisión se detecta de las órdenes completadas. Si todavía no hay órdenes con comisión, se usa una estimación del 0,25 % por lado.

### Cookie de anuncios (opcional)

Sirve para leer tus anuncios activos y verificar precios, mínimos y máximos sin que los cargues a mano.

1. Abrí `https://p2p.binance.com` con la sesión iniciada.
2. Abrí las herramientas de desarrollo del navegador (F12) → **Network**.
3. Recargá y hacé clic en cualquier pedido a `p2p.binance.com`.
4. Copiá el valor completo del encabezado `Cookie` y pegalo en Configuración.

La cookie vence. Si deja de funcionar, el planificador pasa a verificación manual: te pide que confirmes que aplicaste los cambios y esa confirmación se invalida sola si el plan cambia.

## Qué calcula

Cada variable se ajusta sola al libro y a tus saldos. El botón **AUTO** la congela: pasa a **FIJO**, la podés editar, y el resto se recalcula alrededor de ese valor.

| Variable | Criterio automático |
|---|---|
| Ticket | Lo que permiten el Funding libre, el VES disponible y la profundidad del libro |
| Colchón | Una vuelta completa, para poder sostener las dos puntas publicadas |
| Mínimo del anuncio | 20 % del ticket |
| Máximo del anuncio | Una vuelta, la profundidad del libro y el VES disponible |
| Spread objetivo | Percentil 30 del margen neto reciente; al inicio, 0,05 % del precio |
| Comisión | Detectada de tus órdenes completadas |

El precio de venta se ubica un centavo debajo del mejor ask; el de compra, un centavo arriba del mejor bid. El margen neto descuenta las dos comisiones.

## Cómo se usa

1. Cargá el saldo real de tu cuenta Banco de Venezuela en **VES en BDV** y tocá **Reconciliar**. Es el único dato que Binance no puede leer.
2. Revisá **Qué hacer ahora**. Los pasos están ordenados y cada uno tiene su control en **Verificación**.
3. Aplicá los cambios en Binance. PlanP2P no publica ni mueve fondos.
4. Tocá **Verificar ahora** o esperá el tick de 5 segundos. El plan avanza solo cuando el control correspondiente queda en verde.
5. Cuando todo esté en verde, tocá **Iniciar jornada**. Desde ese momento se mide la ganancia real contra la equity inicial.

### Fases

| Fase | Qué significa |
|---|---|
| `CONECTAR` | Faltan claves API |
| `SIN_MERCADO` | No hay libro P2P de Banco de Venezuela |
| `SIN_DATOS` | Binance no responde o la clave no tiene permisos |
| `VERIFICAR` | No se pueden leer los anuncios; hace falta cookie o confirmación manual |
| `CORREGIR` | Los anuncios no coinciden con el precio o los límites |
| `FALTAN_FONDOS` | No alcanza para el ticket mínimo |
| `ARMAR_COLCHON` | Hay que vender USDT para juntar el VES del colchón |
| `MOVER_SPOT` | El USDT está en Spot y hace falta en Funding |
| `ARMAR_USDT` | Hay que comprar USDT antes de empezar |
| `SIN_MARGEN` | El spread no cubre las comisiones o no llega al objetivo |
| `CICLO` | Todo verificado; se puede operar |

## Registro y jornada

- El saldo inicial no se resetea. La primera lectura de Spot y Funding queda como base.
- Las órdenes completadas se aplican al registro una sola vez.
- Las transferencias Spot ↔ Funding se detectan y no cuentan como ganancia.
- Las entradas y salidas externas de USDT o VES quedan en el registro y se descuentan del P&L.
- Si reconciliás el VES después de una orden, la orden no vuelve a mover el registro VES.
- La jornada guarda la equity de inicio, las órdenes, el volumen, la comisión y el spread realizado.

## Datos

```text
data/
  real/
    credentials.json   claves API y cookie
    inputs.json        valores y bloqueos
    ledger.json        base, órdenes, flujos y saldo VES
    session.json       jornada activa o cerrada
  demo/
    ...                mismos archivos, aislados
```

`data/` está en `.gitignore`. Las credenciales se guardan en texto plano en tu disco; no se envían a ningún lado que no sea Binance.

## Variables de entorno

| Variable | Uso |
|---|---|
| `HOST` | Interfaz de escucha. Por defecto `127.0.0.1` |
| `PORT` | Puerto. Por defecto `8787` |
| `BINANCE_API_KEY` | Clave API, pisa la guardada |
| `BINANCE_API_SECRET` | Secret, pisa el guardado |
| `BINANCE_P2P_COOKIE` | Cookie de anuncios, pisa la guardada |
| `DEMO=1` | Modo demo, equivale a `--demo` |

También se puede usar un `config.json` en la raíz:

```json
{
  "host": "127.0.0.1",
  "port": 8787,
  "apiKey": "",
  "apiSecret": "",
  "p2pCookie": "",
  "demo": false
}
```

## Lo que no hace

- No publica anuncios.
- No crea, cancela ni completa órdenes.
- No transfiere entre Spot y Funding.
- No lee tu cuenta bancaria.
- No garantiza que una orden se llene.

El planificador lee, calcula y verifica. La plata la movés vos.

## Estructura

```text
src/
  binance.mjs   endpoints firmados, libro P2P y anuncios
  engine.mjs    cálculo, registro, verificaciones y jornada
  server.mjs    HTTP, SSE y API local
public/
  index.html
  app.js
  style.css
```

## Licencia

MIT.
