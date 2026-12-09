import axios from 'axios';

// An EMPTY VITE_API_URL means "same origin" (used by npm run dev:lan through the Vite proxy)
export const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:5000';

const api = axios.create({
  baseURL: `${API_URL}/api`,
});

// Attach the JWT to every request if we have one
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('vc:token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

export default api;
