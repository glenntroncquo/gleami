import { corsHeaders } from "./cors.ts";

export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
  code?: string;
}

export class OkResponse<T = any> extends Response {
  constructor(
    data: T,
    status: number = 200
  ) {

    super(JSON.stringify(data), {
      status,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json"
      }
    });
  }
}

export class BadResponse extends Response {
  constructor(
    error: string,
    status: number = 400,
    message?: string,
    code?: string,
  ) {
    const response: ApiResponse = {
      success: false,
      error,
      ...(message && { message }),
      ...(code && { code }),
    };

    super(JSON.stringify(response), {
      status,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json"
      }
    });
  }
}

/**
 * A booking the database refused. `errorKey` is the machine-readable reason
 * (e.g. REFERRAL_NOT_NEW_CLIENT); `message` keeps it too for older apps.
 */
export function bookingFailedResponse(errorKey: string): Response {
  const response: ApiResponse & { errorKey: string } = {
    success: false,
    error: "Booking failed",
    message: errorKey,
    code: errorKey,
    errorKey,
  };
  return new Response(JSON.stringify(response), {
    status: 400,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json"
    }
  });
}
export function createCorsResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: corsHeaders
  });
}
