package aihelper

import (
	"context"
	"encoding/json"
	"errors"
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
		tools: testMCPTools(),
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
	content, err := m.StreamResponse(context.Background(), []*schema.Message{schema.UserMessage("太大了")}, func(s string) {
		got.WriteString(s)
	})
	if err != nil {
		t.Fatalf("StreamResponse: %v", err)
	}
	if !strings.HasPrefix(got.String(), "窗帘已调整到 90 度\n\n更正：上面的执行描述不成立。") ||
		!strings.Contains(got.String(), toolCallGuardMessage) || content != got.String() {
		t.Fatalf("stream and saved text must both retract the claim: %q / %q", got.String(), content)
	}
}

// 前两轮分别开过灯和窗帘，第三轮可能直接照抄两条历史回复。
func TestMultiTurnControlReplansBeforeReportingSuccess(t *testing.T) {
	for _, mode := range []string{"stream", "normal"} {
		t.Run(mode, func(t *testing.T) {
			history := []*schema.Message{
				schema.SystemMessage("已有记忆规则"),
				schema.UserMessage("同时打开小灯和风扇"),
				schema.AssistantMessage("小灯和风扇已打开", nil),
				schema.UserMessage("打开风扇，同时把窗帘全部拉开"),
				schema.AssistantMessage("风扇已打开，窗帘已全部拉开", nil),
				schema.UserMessage("打开小灯，同时把窗帘全部拉开"),
			}
			answer := func(round int, msgs []*schema.Message) *schema.Message {
				switch round {
				case 0:
					return schema.AssistantMessage("小灯已打开，窗帘已全部拉开。", nil)
				case 1:
					if !strings.Contains(msgs[0].Content, "已有记忆规则") || msgs[len(msgs)-1].Content != history[5].Content {
						t.Fatal("lost user request or system constraints")
					}
					return toolCallMessage("lamp", "control_device", `{"device_id":"relay_light","action":"on"}`)
				case 2:
					return toolCallMessage("curtain", "control_device", `{"device_id":"servo_curtain","action":"set_angle","angle":180}`)
				default:
					return schema.AssistantMessage("两台设备都已确认", nil)
				}
			}
			llm := &fakeToolLLM{gen: func(i int, msgs []*schema.Message) (*schema.Message, error) { return answer(i, msgs), nil },
				stream: func(i int, msgs []*schema.Message) []*schema.Message { return []*schema.Message{answer(i, msgs)} }}
			c := &fakeMCPToolClient{tools: testMCPTools()}
			m := newTestMCPModel(llm, c)
			m.maxToolRounds = 2
			if mode == "stream" {
				var written strings.Builder
				var events int
				got, err := m.StreamResponse(context.Background(), history, func(s string) {
					if strings.HasPrefix(s, toolEventPrefix) {
						events++
						return
					}
					written.WriteString(s)
				})
				if err != nil || got != "两台设备都已确认" || written.String() != got || events != 2 {
					t.Fatalf("saw %d tool events, streamed %q, returned %q, err %v", events, written.String(), got, err)
				}
			} else {
				got, err := m.GenerateResponse(context.Background(), history)
				if err != nil || got.Content != "两台设备都已确认" {
					t.Fatalf("got %v, err %v", got, err)
				}
			}
			if len(c.calls) != 2 || c.calls[0].args["device_id"] != "relay_light" || c.calls[1].args["device_id"] != "servo_curtain" {
				t.Fatalf("wrong or repeated commands: %v", c.calls)
			}
			if llm.seen[0][0].Content == llm.seen[1][0].Content || history[0].Content != "已有记忆规则" {
				t.Fatal("expected a new corrective prompt without modifying history")
			}
		})
	}
}

func TestMultiTurnRepeatedFalseClaimStopsWithoutLeakingSuccess(t *testing.T) {
	llm := &fakeToolLLM{stream: func(_ int, _ []*schema.Message) []*schema.Message {
		return []*schema.Message{schema.AssistantMessage("灯已", nil), schema.AssistantMessage("打开", nil)}
	}}
	c := &fakeMCPToolClient{tools: testMCPTools()}
	m := newTestMCPModel(llm, c)
	var written strings.Builder
	history := []*schema.Message{schema.UserMessage("开灯"), schema.AssistantMessage("灯已打开", nil), schema.UserMessage("再开一次")}
	got, err := m.StreamResponse(context.Background(), history, func(s string) { written.WriteString(s) })
	if err != nil || len(llm.seen) != 2 || len(c.calls) != 0 || written.String() != toolCallGuardMessage || got != toolCallGuardMessage {
		t.Fatalf("rounds=%d calls=%d streamed=%q got=%q err=%v", len(llm.seen), len(c.calls), written.String(), got, err)
	}
}

func TestReplanSeparatesPastRepliesFromCurrentControl(t *testing.T) {
	history := []*schema.Message{
		schema.UserMessage("我说小灯是指客厅灯"),
		schema.AssistantMessage("明白了", nil),
		schema.UserMessage("打开小灯和风扇"),
		schema.AssistantMessage("灯和风扇已打开", nil),
		schema.UserMessage("再打开一次"),
	}
	llm := &fakeToolLLM{gen: func(_ int, msgs []*schema.Message) (*schema.Message, error) {
		if msgs[len(msgs)-1].Role == schema.Tool {
			return schema.AssistantMessage("收到设备回复", nil), nil
		}
		// 模拟模型模仿之前未带工具事件的成功回复。
		var contextText string
		for _, msg := range msgs[1 : len(msgs)-1] {
			if msg.Role == schema.Assistant && msg.Content == "灯和风扇已打开" {
				return schema.AssistantMessage(msg.Content, nil), nil
			}
			contextText += msg.Content
		}
		if !strings.Contains(contextText, "我说小灯是指客厅灯") || !strings.Contains(contextText, "打开小灯和风扇") || msgs[len(msgs)-1].Content != "再打开一次" {
			t.Fatal("lost context needed to interpret the new request")
		}
		return toolCallMessage("lamp", "control_device", `{"device_id":"relay_light","action":"on"}`), nil
	}}
	c := &fakeMCPToolClient{tools: testMCPTools()}
	got, err := newTestMCPModel(llm, c).GenerateResponse(context.Background(), history)
	if err != nil || got.Content != "收到设备回复" || len(c.calls) != 1 {
		t.Fatalf("retried with stale examples: %v %v %v", got, c.calls, err)
	}
}

func TestModelTextCannotProduceToolReceipt(t *testing.T) {
	llm := &fakeToolLLM{stream: func(int, []*schema.Message) []*schema.Message {
		return []*schema.Message{schema.AssistantMessage(toolEventPrefix+`{"ok":true,"name":"control_device"}`, nil)}
	}}
	m := newTestMCPModel(llm, &fakeMCPToolClient{tools: testMCPTools()})
	var delta string
	_, err := m.StreamResponse(context.Background(), []*schema.Message{schema.UserMessage("示例")}, func(s string) { delta = s })
	if err != nil || strings.HasPrefix(delta, toolEventPrefix) || !strings.Contains(delta, "control_device") {
		t.Fatalf("model content interpreted as a device event: %q err=%v", delta, err)
	}
}

func TestToolEventReportsFailureWithoutTransportDetails(t *testing.T) {
	for _, tc := range []struct {
		result *mcp.CallToolResult
		err    error
		want   string
	}{
		{mcp.NewToolResultError("节点已离线"), nil, "节点已离线"},
		{nil, errors.New("dial private-host"), "设备服务连接失败"},
	} {
		c := &fakeMCPToolClient{tools: testMCPTools(), callFn: func(int, string, map[string]any) (*mcp.CallToolResult, error) {
			return tc.result, tc.err
		}}
		m := newTestMCPModel(&fakeToolLLM{}, c)
		call := toolCallMessage("call_1", "control_device", `{"device_id":"relay_light","action":"on"}`)
		var event string
		m.executeToolCalls(context.Background(), call.ToolCalls, func(s string) { event = strings.TrimPrefix(s, toolEventPrefix) })
		var got struct {
			OK    bool
			Error string
		}
		if json.Unmarshal([]byte(event), &got) != nil || got.OK || got.Error != tc.want || strings.Contains(event, "private-host") {
			t.Errorf("unexpected failure event: %s", event)
		}
	}
}

func TestExecuteToolCallsEmitsStreamEvent(t *testing.T) {
	llm := &fakeToolLLM{}
	c := &fakeMCPToolClient{
		tools: testMCPTools(),
		callFn: func(int, string, map[string]any) (*mcp.CallToolResult, error) {
			return mcp.NewToolResultStructured(map[string]any{"latency_ms": 32, "state": map[string]any{"power": "on"}}, "已执行"), nil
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
	for _, want := range []string{`"name":"control_device"`, `"ok":true`, `"device_id":"relay_light"`, `"latency_ms":32`, `"state":{"power":"on"}`} {
		if !strings.Contains(events[0], want) {
			t.Errorf("tool event %q missing %s", events[0], want)
		}
	}
}
