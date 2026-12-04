import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { describe, expect, it } from "vitest";
import { apiClient } from "./api.client";

const captureRequest = () => {
  let captured: InternalAxiosRequestConfig | undefined;
  const adapter: AxiosAdapter = async (config) => {
    captured = config;
    return {
      config,
      data: null,
      headers: {},
      status: 200,
      statusText: "OK",
    };
  };

  return {
    adapter,
    getCaptured: () => captured,
  };
};

describe("apiClient Content-Type", () => {
  it("FormData를 JSON으로 직렬화하지 않는다", async () => {
    const formData = new FormData();
    formData.append("file", new File(["content"], "sample.pdf", { type: "application/pdf" }));
    const { adapter, getCaptured } = captureRequest();

    await apiClient.post("/files/v2", formData, { adapter });

    expect(getCaptured()?.data).toBe(formData);
    expect(getCaptured()?.headers.getContentType()).not.toBe("application/json");
  });

  it("일반 객체 요청에는 JSON Content-Type을 자동 설정한다", async () => {
    const { adapter, getCaptured } = captureRequest();

    await apiClient.post("/example", { value: true }, { adapter });

    expect(getCaptured()?.data).toBe('{"value":true}');
    expect(getCaptured()?.headers.getContentType()).toBe("application/json");
  });
});
