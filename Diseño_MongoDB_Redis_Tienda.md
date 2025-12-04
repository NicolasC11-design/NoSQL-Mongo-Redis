
# Diseño y construcción: Tienda Online (MongoDB + Redis)

**Resumen**

Proyecto: **Tienda online** (e-commerce) que usa MongoDB como almacenamiento primario y Redis para acelerar lecturas, manejar sesiones, colas y rankings.

Objetivos cumplidos (requisitos solicitados):
- **MongoDB**: base de datos con varias colecciones; documentos con campos anidados y arreglos; ejemplos de operaciones **CRUD** (insertar, consultar, actualizar, eliminar).
- **Redis**: uso de **al menos 3 tipos de datos** (strings, hashes, lists, sets, sorted sets); **ejemplo con TTL**; modelado para complementar MongoDB (caché, sesiones, cola de tareas, rankings).

---

## 1. Modelo conceptual

Entidades principales:
- **users**: clientes/usuarios.
- **products**: productos a la venta.
- **orders**: pedidos realizados por usuarios.
- **inventory**: historial y control de stock (opcional: para auditoría).
- **reviews**: reseñas de productos (podrían estar embebidas en products o en colección separada).

Decisión: usar Colecciones separadas para `products` y `orders`; mantener reseñas como subdocumentos en `products` (ejemplo de anidamiento) y también una colección `reviews` para operaciones analíticas (ejemplo de duplicación controlada).

---

## 2. MongoDB — Esquemas de ejemplo (documentos)

### Base de datos: `tienda` (nombre)

### Colección: `users`
```js
{
  _id: ObjectId("64f1b2a3c9e1f2a3b4c5d6e7"),
  email: "nicolas@example.com",
  name: { first: "Nicolás", last: "Cristiano" },
  phone: "+57-300-0000000",
  addresses: [
    { label: "Casa", street: "Calle 1", city: "Bogotá", zip: "110111" },
    { label: "Trabajo", street: "Av 2", city: "Medellín", zip: "050101" }
  ],
  createdAt: ISODate("2025-10-01T12:34:56Z"),
  lastLogin: ISODate("2025-11-20T09:00:00Z")
}
```

> Aquí vemos un **campo anidado** (`name`) y un **arreglo** (`addresses`).


### Colección: `products`
```js
{
  _id: ObjectId("6512c3f..."),
  sku: "P-0001",
  title: "Auriculares inalámbricos X100",
  description: "Auriculares con cancelación de ruido, 30h batería",
  price: 159900, // en centavos
  categories: ["audio", "gadget"],
  attributes: {
    color: ["negro", "blanco"],
    weight_g: 250,
    battery_h: 30
  },
  stock: 120,
  ratings: {
    average: 4.5,
    count: 124
  },
  reviews: [
    { userId: ObjectId("64f1b2..."), rating: 5, text: "¡Excelente!", createdAt: ISODate() }
  ],
  createdAt: ISODate(),
  updatedAt: ISODate()
}
```

> `reviews` es un **arreglo de subdocumentos** dentro de `products`.


### Colección: `orders`
```js
{
  _id: ObjectId(),
  orderNumber: "ORD-20251103-0001",
  userId: ObjectId("64f1b2a3c9e1f2a3b4c5d6e7"),
  items: [
    { productId: ObjectId("6512c3f..."), sku: "P-0001", qty: 1, unitPrice: 159900 }
  ],
  shippingAddress: { street: "Calle 1", city: "Bogotá", zip: "110111" },
  status: "processing", // processing, shipped, delivered, cancelled
  totals: { subTotal: 159900, shipping: 15000, tax: 0, total: 174900 },
  createdAt: ISODate(),
  updatedAt: ISODate()
}
```


### Colección: `inventory` (opcional)
```js
{
  _id: ObjectId(),
  productId: ObjectId("6512c3f..."),
  change: -1, // negativo si se disminuye
  reason: "order:ORD-20251103-0001",
  at: ISODate(),
  by: "order-service"
}
```

---

## 3. MongoDB — Operaciones CRUD (mongosh)

### Conectar (mongosh)
```bash
mongosh "mongodb://localhost:27017/tienda"
```

### Insertar (Create)
```js
// Insertar un producto
db.products.insertOne({
  sku: "P-0002",
  title: "Smartwatch Z",
  price: 89900,
  categories: ["wearable"],
  attributes: { battery_h: 48 },
  stock: 50,
  createdAt: new Date(),
  updatedAt: new Date()
});

// Insertar un usuario
db.users.insertOne({ email: "ana@ejemplo.com", name: { first: "Ana", last: "Perez" }, createdAt: new Date() });
```

### Consultar (Read)
```js
// Buscar producto por sku
db.products.findOne({ sku: "P-0001" });

// Productos en la categoría "audio" ordenados por rating
db.products.find({ categories: "audio" }).sort({ "ratings.average": -1 }).limit(10).toArray();

// Obtener órdenes de un usuario
db.orders.find({ userId: ObjectId("64f1b2a3c9e1f2a3b4c5d6e7") }).sort({ createdAt: -1 });
```

### Actualizar (Update)
```js
// Actualizar stock al vender 1 unidad (operación segura con $inc)
db.products.updateOne({ sku: "P-0001" }, { $inc: { stock: -1 }, $set: { updatedAt: new Date() } });

// Agregar una reseña (push a arreglo)
db.products.updateOne(
  { sku: "P-0001" },
  { $push: { reviews: { userId: ObjectId("64f1b2a3"), rating: 5, text: "Buen producto", createdAt: new Date() } }, $inc: { "ratings.count": 1 }, $set: { "ratings.average": 4.52 } }
);

// Cambiar el estado de una orden
db.orders.updateOne({ orderNumber: "ORD-20251103-0001" }, { $set: { status: "shipped", updatedAt: new Date() } });
```

### Eliminar (Delete)
```js
// Eliminar un producto (suprimirlo)
db.products.deleteOne({ sku: "P-OLD-123" });

// Eliminar órdenes de prueba
db.orders.deleteMany({ status: "test" });
```

---

## 4. MongoDB — Ejemplos de agregación (analytics)

### Total vendido por producto (pipeline simplificado)
```js
db.orders.aggregate([
  { $unwind: "$items" },
  { $group: { _id: "$items.productId", totalQty: { $sum: "$items.qty" }, revenue: { $sum: { $multiply: ["$items.qty", "$items.unitPrice"] } } } },
  { $lookup: { from: "products", localField: "_id", foreignField: "_id", as: "product" } },
  { $unwind: "$product" },
  { $project: { sku: "$product.sku", title: "$product.title", totalQty: 1, revenue: 1 } },
  { $sort: { revenue: -1 } }
]);
```

---

## 5. Redis — Modelado y ejemplos

### Objetivo en Redis
Usar Redis para: sesiones (strings), caché de productos (hash), cola de pedidos (list), ranking/top ventas (sorted set), y conjunto de usuarios activos (set). Incluir TTL para sesiones.

A continuación se muestran ejemplos de comandos en **CLI de Redis** y pseudocódigo de uso.


### 5.1 Sesiones — Strings + TTL
- Key: `session:{sessionId}`
- Tipo: **string** (JSON serializado) o **hash** (si prefieres campos)

```bash
# Guardar sesión con TTL de 30 minutos (1800 segundos)
SETEX session:abc123 1800 "{\"userId\":\"64f1b2a3...\",\"cart\":[]}"

# Leer sesión
GET session:abc123

# Extender TTL (ej. actividad del usuario)
EXPIRE session:abc123 1800
```

> También se puede usar `HSET` en un hash y `EXPIRE` sobre la key. Ejemplo: `HSET session:abc123 userId 64f1b2a3` y `EXPIRE session:abc123 1800`.


### 5.2 Caché de producto — Hash
- Key: `product:cache:{sku}`
- Tipo: **hash** para acceder a campos específicos sin leer JSON entero.

```bash
HSET product:cache:P-0001 sku P-0001 title "Auriculares X100" price 159900 stock 120 ratings_avg 4.5

# Leer todo
HGETALL product:cache:P-0001

# Leer campo específico
HGET product:cache:P-0001 price

# Borrar cache al actualizar el producto en Mongo
DEL product:cache:P-0001
```

**Patrón cache-aside (lectura):**
1. Intentar `HGETALL product:cache:{sku}`
2. Si existe -> servir desde Redis
3. Si no existe -> cargar desde Mongo, `HSET` en Redis, devolver. (Opcional: setear TTL corto en cache si quieres expiración automática)

```bash
# Establecer TTL para la cache (ej. 1 hora)
EXPIRE product:cache:P-0001 3600
```


### 5.3 Cola de procesamiento (orders) — List
- Key: `queue:orders`
- Tipo: **list** (LPUSH / BRPOP para worker)

```bash
# Push de nueva orden (ejemplo: el worker sacará con BRPOP)
LPUSH queue:orders "ORD-20251103-0001"

# Worker consume la cola (bloqueante)
BRPOP queue:orders 0
```

Uso típico: microservicio de pago/fulfillment pushea ID de orden a la lista; worker(s) consumen y procesan (descargar stock, enviar e-mail, generar shipping label).


### 5.4 Ranking / Top ventas — Sorted Set
- Key: `top:sales` (zset)
- Score: cantidad vendida o revenue

```bash
# Incrementar ventas para un producto en 1 unidad
ZINCRBY top:sales 1 P-0001

# Consultar top 10
ZREVRANGE top:sales 0 9 WITHSCORES
```

Usos: mostrar "Más vendidos" en la home rápidamente, sin consultas agregadas en Mongo.


### 5.5 Set de usuarios activos — Set
- Key: `active:users` (set)

```bash
SADD active:users 64f1b2a3
SISMEMBER active:users 64f1b2a3  # check
SMEMBERS active:users
```

Podrías combinar esto con TTLs por sesión: cuando la sesión expira, remover al usuario del `active:users`.

---

## 6. Ejemplo de flujo (caché + Redis + Mongo)

**Lectura de producto (Cache-aside):**
1. Cliente pide `/products/P-0001`.
2. App intenta `HGETALL product:cache:P-0001` en Redis.
   - Si existe: devuelve datos.
   - Si no existe: hacer `db.products.findOne({ sku: "P-0001" })`, luego `HSET product:cache:P-0001 ...` y `EXPIRE product:cache:P-0001 3600`.

**Compra (orden)**
1. Crear orden en Mongo: `db.orders.insertOne(...)`.
2. Insertar record en `inventory` y `db.products.updateOne({ sku }, { $inc: { stock: -qty } })` usando transacción o secuencia segura si es crítico.
3. Pushear `LPUSH queue:orders <orderId>` para que workers procesen envío, notificaciones, etc.
4. Incrementar `ZINCRBY top:sales <qty> <sku>` en Redis.
5. Invalidar cache: `DEL product:cache:<sku>` (o actualizar fields relevantes).

---

## 7. Ejemplos en Node.js (pseudo-código)

### Dependencias sugeridas
```
npm i mongodb ioredis
```

### Ejemplo: obtener producto (cache-aside)
```js
const { MongoClient, ObjectId } = require('mongodb');
const Redis = require('ioredis');
const redis = new Redis();
const client = new MongoClient('mongodb://localhost:27017');
await client.connect();
const db = client.db('tienda');

async function getProductBySku(sku) {
  const key = `product:cache:${sku}`;
  const cached = await redis.hgetall(key);
  if (Object.keys(cached).length) {
    return cached; // recuerda convertir tipos si es necesario
  }
  const product = await db.collection('products').findOne({ sku });
  if (!product) return null;
  // guardar en redis
  await redis.hset(key, {
    sku: product.sku,
    title: product.title,
    price: product.price,
    stock: product.stock,
    ratings_avg: product.ratings?.average ?? 0
  });
  await redis.expire(key, 3600);
  return product;
}
```


### Ejemplo: crear orden y push a cola
```js
async function createOrder(order) {
  const res = await db.collection('orders').insertOne(order);
  await redis.lpush('queue:orders', order.orderNumber);
  // actualizar ranking
  order.items.forEach(item => {
    redis.zincrby('top:sales', item.qty, item.sku);
  });
  // invalidar cache(s)
  order.items.forEach(item => redis.del(`product:cache:${item.sku}`));
  return res.insertedId;
}
```

---

## 8. Buenas prácticas y consideraciones

- **Consistencia eventual**: Redis es cache y volatile; siempre considera que la verdad está en MongoDB. Invalidar cache o usar short TTL.
- **Atomicidad en stock**: si el stock es crítico, usa transacciones en MongoDB (si trabajas con replica set) o un contador en Redis con controles (ej. `DECR` con check) y persistir en Mongo luego.
- **TTL en sesiones**: usar TTL razonable y renovar en actividad.
- **Seguridad**: no almacenar datos sensibles en texto plano en Redis. Usa encriptación/secure flags en cookies, y configura Redis con AUTH y redes privadas.
- **Persistencia**: Redis puede configurarse con RDB/AOF; para datos críticos (como cambios de stock) no confiar solo en Redis.
- **Escalado**: shardear MongoDB si volumen crece; usar Redis Cluster para alta carga.

---

## 9. Checklist de entregables (lo que hemos incluido aquí)
- [x] Varios documentos de MongoDB con campos anidados y arreglos.
- [x] Ejemplos de CRUD (insert, find, update, delete).
- [x] Uso de Redis con *strings*, *hashes*, *lists*, *sets* y *sorted sets* (más de 3 tipos).
- [x] Ejemplo con TTL (`SETEX`/`EXPIRE` en sesiones y caché).
- [x] Modelado y ejemplos prácticos que complementan Mongo (cache, sessions, queue, rankings).

---

Si quieres, puedo:
- Generar un `docker-compose.yml` con servicios Mongo y Redis y un script de inicialización.
- Entregar un **seed script** (JS) que inserte datos de ejemplo en Mongo y pruebas en Redis.
- Convertir esto en un archivo `.md` o en un paquete `.zip` listo para descargar.
