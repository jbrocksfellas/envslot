/** @jsxImportSource hono/jsx */
import { Layout } from "./layout";

export const errorPage = (status: number, message: string) => (
  <Layout title={`Error ${status}`}>
    <article>
      <h2>{status === 404 ? "Not found" : status === 403 ? "Forbidden" : "Something went wrong"}</h2>
      <p>{message}</p>
      <a href="/">← Back to projects</a>
    </article>
  </Layout>
);
