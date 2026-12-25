import "dotenv/config";
import pg from "pg";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 3000,
  max: 10,
});

pool.on("error", (error) => {
  console.error("Idle database connection failed", error.message);
});
