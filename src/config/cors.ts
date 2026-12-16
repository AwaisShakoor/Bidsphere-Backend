const defaultOrigins = [
  "http://localhost:3000",
  "https://bidsphere-demo.vercel.app",
  "https://bidsphere.vercel.app",
];

export const corsOrigins = [
  ...defaultOrigins,
  process.env.FRONTEND_URL,
  ...(process.env.CORS_ORIGINS?.split(",") ?? []),
]
  .map((origin) => origin?.trim())
  .filter((origin): origin is string => Boolean(origin))
  .filter((origin, index, list) => list.indexOf(origin) === index);
