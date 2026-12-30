import type { HeraRpcResult, HttpRpcReply, HttpRpcRequest } from "@sibylline-labs/hera";
import type {
  BreachPage,
  BreachQuery,
  Registration,
  RegistrationOutcome,
  ReportOutcome,
  Submission,
} from "@open-fuel-finder/aggregator/contract";
import type { AdmissionDoor, OperatorDoor } from "@open-fuel-finder/enrolment/contract";

export const SERVICE = "open-fuel-finder-gateway";
export const AGGREGATOR = "open-fuel-finder-aggregator";
export const ENROLMENT = "open-fuel-finder-enrolment";

interface HttpBinding {
  handle(request: HttpRpcRequest): Promise<HeraRpcResult<HttpRpcReply>>;
}

export interface GatewayEnv {
  /** @pragma:key srn:secret:open-fuel-finder-gateway/SESSION_SIGNING_KEY */
  readonly SESSION_SIGNING_KEY?: string;
  /** @pragma:key srn:secret:open-fuel-finder-gateway/OAUTH_CLIENTS */
  readonly OAUTH_CLIENTS?: string;
  readonly FEED_INGEST: Fetcher;
  readonly SEARCH: HttpBinding;
  readonly SNAPSHOT: HttpBinding;
  readonly AGGREGATOR: {
    register(input: Registration): Promise<HeraRpcResult<readonly RegistrationOutcome[]>>;
    submit(input: Submission): Promise<HeraRpcResult<readonly ReportOutcome[]>>;
  };
  readonly AUDIT: {
    breaches(query: BreachQuery): Promise<HeraRpcResult<BreachPage>>;
  };
  readonly ADMISSION: AdmissionDoor;
  readonly ENROLMENT: OperatorDoor;
}
