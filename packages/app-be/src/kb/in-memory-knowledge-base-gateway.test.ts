import { InMemoryKnowledgeBaseGateway } from "./in-memory-knowledge-base-gateway.js";
import { describeKnowledgeBaseGatewayContract } from "./knowledge-base-gateway.contract.js";

describeKnowledgeBaseGatewayContract(
  "InMemoryKnowledgeBaseGateway",
  (seed) => new InMemoryKnowledgeBaseGateway(seed),
);
