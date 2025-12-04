
/*
Simple seed script (Node.js)
Requires: npm i mongodb ioredis
Run: node seed.js
*/
const { MongoClient } = require('mongodb');
const Redis = require('ioredis');
(async () => {
  const client = new MongoClient('mongodb://localhost:27017');
  await client.connect();
  const db = client.db('tienda');

  await db.collection('products').insertMany([
    { sku: 'P-0001', title: 'Auriculares X100', price: 159900, categories: ['audio', 'gadget'], stock: 120, ratings: { average: 4.5, count: 124 }, createdAt: new Date(), updatedAt: new Date() },
    { sku: 'P-0002', title: 'Smartwatch Z', price: 89900, categories: ['wearable'], stock: 50, ratings: { average: 4.2, count: 20 }, createdAt: new Date(), updatedAt: new Date() }
  ]);

  await db.collection('users').insertOne({ email: 'nicolas@example.com', name: { first: 'Nicolás', last: 'Cristiano' }, createdAt: new Date() });

  const redis = new Redis();
  await redis.hset('product:cache:P-0001', 'sku', 'P-0001', 'title', 'Auriculares X100', 'price', '159900', 'stock', '120', 'ratings_avg', '4.5');
  await redis.expire('product:cache:P-0001', 3600);

  console.log('Seed completo');
  process.exit(0);
})();
