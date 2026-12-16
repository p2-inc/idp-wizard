import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { getRuntimeConfig } from "@/runtime-config";

export const Route = createFileRoute("/start/")({
  beforeLoad: () => {
    if (!getRuntimeConfig().nativeOrganizations) throw notFound();
    throw redirect({ to: "/start/setup", replace: true });
  },
});
