/** Tabela de rotas da API do EDUCA MOZ. */
import { createDispatcher, type RouteDef } from "./http";
import { authRoutes } from "./handlers/auth";
import { accountRoutes } from "./handlers/account";
import { aiRoutes } from "./handlers/ai";
import { libraryRoutes } from "./handlers/library";
import { courseRoutes } from "./handlers/courses";
import { assessmentRoutes } from "./handlers/assessments";
import { communityRoutes } from "./handlers/community";
import { certificateRoutes } from "./handlers/certificates";
import { billingRoutes } from "./handlers/billing";
import { adminRoutes } from "./handlers/admin";

export const routes: RouteDef[] = [
  ...authRoutes,
  ...accountRoutes,
  ...aiRoutes,
  ...libraryRoutes,
  ...courseRoutes,
  ...assessmentRoutes,
  ...communityRoutes,
  ...certificateRoutes,
  ...billingRoutes,
  ...adminRoutes,
];

export const dispatch = createDispatcher(routes);
