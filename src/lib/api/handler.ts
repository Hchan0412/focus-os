import { RequestProblem } from "./request";
import { apiError, requestId } from "./response";

export function handleApi(
  action: (currentRequestId: string) => Promise<Response>,
) {
  const currentRequestId = requestId();
  return action(currentRequestId).catch((error: unknown) => {
    if (error instanceof RequestProblem)
      return apiError(error.status, error.code, error.message, {
        requestId: currentRequestId,
        details: error.details,
      });
    return apiError(500, "INTERNAL_ERROR", "伺服器暫時無法完成請求", {
      requestId: currentRequestId,
    });
  });
}
