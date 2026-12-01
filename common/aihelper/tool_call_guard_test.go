package aihelper

import (
	"context"
	"strings"
	"testing"

	"github.com/cloudwego/eino/schema"
	"github.com/mark3labs/mcp-go/mcp"
)

func TestHasCompletionClaim(t *testing.T) {
	cases := []struct {
		text string
		want bool
	}{
		{"窗帘已调整到一半（角度 90）", true},
		{"灯已经打开了", true},
		{"风扇关掉了", true},
		{"我把窗帘设置成 90 度了", true},
		{"你好，你可以做什么", false},
		{"请说出要控制的设备与动作", false},
		{"灯当前是什么状态？", false},
	}
	for _, c := range cases {
		if got := hasCompletionClaim(c.text); got != c.want {
			t.Errorf("hasCompletionClaim(%q) = %v, want %v", c.text, got, c.want)
		}
	}
}

func TestGenerateResponseBlocksHallucinatedCompletion(t *testing.T) {
	llm := &fakeToolLLM{}
	llm.gen = func(int, []*schema.Message) (*schema.Message, error) {
		return schema.AssistantMessage("灯已经打开了", nil), nil
	}
	c := &fakeMCPToolClient{tools: testMCPTools()}
	m := newTestMCPModel(llm, c)

	got, err := m.GenerateResponse(context.Background(), []*schema.Message{schema.UserMessage("开灯")})
	if err != nil {
		t.Fatalf("GenerateResponse: %v", err)
	}
	if got.Content != toolCallGuardMessage {
		t.Fatalf("expected guard message, got %q", got.Content)
	}
}

func TestGenerateResponseAllowsClaimAfterToolCall(t *testing.T) {
	llm := &fakeToolLLM{}
	llm.gen = func(round int, _ []*schema.Message) (*schema.Message, error) {
		if round == 0 {
			return toolCallMessage("call_1", "control_device", `{"device_id":"relay_light","action":"on"}`), nil
		}
		return schema.AssistantMessage("灯已经打开了", nil), nil
	}
	c := &fakeMCPToolClient{
		tools:  testMCPTools(),
		callFn: func(int, string, map[string]any) (*mcp.CallToolResult, error) {
			return mcp.NewToolResultText("已执行"), nil
		},
	}
	m := newTestMCPModel(llm, c)

	got, err := m.GenerateResponse(context.Background(), []*schema.Message{schema.UserMessage("开灯")})
	if err != nil {
		t.Fatalf("GenerateResponse: %v", err)
	}
	if got.Content != "灯已经打开了" {
		t.Fatalf("valid completion was blocked: %q", got.Content)
	}
}

func TestStreamResponseAppendsGuard(t *testing.T) {
	llm := &fakeToolLLM{}
	llm.stream = func(int, []*schema.Message) []*schema.Message {
		return []*schema.Message{schema.AssistantMessage("窗帘已调整到 90 度", nil)}
	}
	c := &fakeMCPToolClient{tools: testMCPTools()}
	m := newTestMCPModel(llm, c)

	var got strings.Builder
	_, err := m.StreamResponse(context.Background(), []*schema.Message{schema.UserMessage("太大了")}, func(s string) {
		got.WriteString(s)
	})
	if err != nil {
		t.Fatalf("StreamResponse: %v", err)
	}
	if !strings.Contains(got.String(), toolCallGuardMessage) {
		t.Fatalf("guard message missing from stream: %q", got.String())
	}
}

func TestExecuteToolCallsEmitsStreamEvent(t *testing.T) {
	llm := &fakeToolLLM{}
	c := &fakeMCPToolClient{
		tools: testMCPTools(),
		callFn: func(int, string, map[string]any) (*mcp.CallToolResult, error) {
			return mcp.NewToolResultText("已执行"), nil
		},
	}
	m := newTestMCPModel(llm, c)

	var events []string
	call := toolCallMessage("call_1", "control_device", `{"device_id":"relay_light","action":"on"}`).ToolCalls[0]
	m.executeToolCalls(context.Background(), []schema.ToolCall{call}, func(s string) {
		events = append(events, s)
	})

	if len(events) != 1 || !strings.HasPrefix(events[0], toolEventPrefix) {
		t.Fatalf("expected one tool event, got %+v", events)
	}
	for _, want := range []string{`"name":"control_device"`, `"ok":true`, `"device_id":"relay_light"`} {
		if !strings.Contains(events[0], want) {
			t.Errorf("tool event %q missing %s", events[0], want)
		}
	}
}
