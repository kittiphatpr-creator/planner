/* =========================================================
   store.js — ที่เก็บข้อมูลผู้ใช้
   - มี MONGODB_URI ใน .env → ใช้ MongoDB (เช่น MongoDB Atlas)
   - ไม่มี → ใช้ไฟล์ users.json (เหมาะกับทดลองในเครื่อง)
   ทุกฟังก์ชันเป็น async เพื่อให้สลับ backend ได้โดยไม่ต้องแก้ server.js
========================================================= */
const fs = require("fs");
const path = require("path");

/* ---------- JSON file backend ---------- */
function jsonStore(file) {
  const load = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : []);
  const save = (users) => fs.writeFileSync(file, JSON.stringify(users, null, 2));

  return {
    kind: "json",
    async init() {},
    async findByUsername(username) {
      return load().find((u) => u.username === username) || null;
    },
    async findBySession(hash) {
      return load().find((u) => (u.sessions || []).includes(hash)) || null;
    },
    async insert(user) {
      const users = load();
      if (users.some((u) => u.username === user.username)) {
        const e = new Error("duplicate"); e.code = 11000; throw e;
      }
      users.push(user);
      save(users);
    },
    /** เขียนทับทั้ง record ของ user คนนี้ */
    async update(user) {
      const users = load();
      const i = users.findIndex((u) => u.username === user.username);
      if (i < 0) throw new Error("user not found");
      users[i] = user;
      save(users);
    }
  };
}

/* ---------- MongoDB backend ---------- */
function mongoStore(uri, dbName, injectedCollection) {
  let col = injectedCollection || null;
  let client = null;
  const strip = (doc) => {
    if (!doc) return null;
    const { _id, ...rest } = doc;
    return rest;
  };

  return {
    kind: "mongodb",
    async init() {
      if (!col) {
        const { MongoClient } = require("mongodb");
        client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
        await client.connect();
        col = client.db(dbName).collection("users");
      }
      await col.createIndex({ username: 1 }, { unique: true });
      await col.createIndex({ sessions: 1 });
    },
    async findByUsername(username) {
      return strip(await col.findOne({ username: String(username) }));
    },
    async findBySession(hash) {
      return strip(await col.findOne({ sessions: String(hash) }));
    },
    async insert(user) {
      await col.insertOne({ ...user });           // unique index → error code 11000 ถ้าชื่อซ้ำ
    },
    async update(user) {
      const r = await col.replaceOne({ username: user.username }, { ...user });
      if (!r.matchedCount) throw new Error("user not found");
    },
    async close() { if (client) await client.close(); }
  };
}

function createStore(opts = {}) {
  const uri = opts.uri ?? process.env.MONGODB_URI;
  if (uri || opts.collection) {
    return mongoStore(uri, opts.dbName || process.env.MONGODB_DB || "mealplanner", opts.collection);
  }
  return jsonStore(opts.file || path.join(__dirname, "users.json"));
}

module.exports = { createStore };
