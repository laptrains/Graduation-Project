package router

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"GopherAI/common/mcp/server"
	"GopherAI/pkg/device"
	"GopherAI/pkg/devproto"
	mcp "github.com/mark3labs/mcp-go/server"
)

// 只替换硬件；请求穿过 Gin、HTTP MCP、工具校验和真实回执匹配。
type loopback struct{ commander *device.Commander }

func (p *loopback) Publish(_ context.Context, _ string, _ byte, _ bool, data []byte) error {
	var cmd devproto.Command
	if err := json.Unmarshal(data, &cmd); err != nil {
		return err
	}
	status, _ := json.Marshal(devproto.ActuatorStatus{DeviceID: cmd.DeviceID, ReqID: cmd.ReqID, Success: true, State: cmd.Params})
	p.commander.HandleStatus(devproto.StatusTopic(cmd.DeviceID), status)
	return nil
}

func TestConsoleDevices(t *testing.T) {
	pub := &loopback{}
	cmd := device.NewCommander(device.NewRegistry(device.DefaultDevices()), pub)
	pub.commander = cmd
	s := httptest.NewServer(mcp.NewStreamableHTTPServer(server.New(cmd)))
	defer s.Close()
	t.Setenv("MCP_SERVER_URL", s.URL+"/mcp")
	r := InitRouter()
	request := func(body string, wants ...string) {
		t.Helper()
		method, path := "GET", "/api/v1/AI/devices"
		if body != "" {
			method, path = "POST", path+"/control"
		}
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		for _, want := range wants {
			if !strings.Contains(w.Body.String(), want) {
				t.Errorf("%s %s got %s, missing %s", method, body, w.Body.String(), want)
				break
			}
		}
	}
	request("", `"status_code":1000`, `"node":"unknown"`, `"state":null`, `"relay_light"`, `"relay_fan"`, `"servo_curtain"`)
	cmd.HandleStatus("home/esp32_01/status", []byte(`{"online":true}`))
	request(`{"device_id":"servo_curtain","action":"set_angle","angle":90}`, `"status_code":1000`, `"state":{"angle":90}`, `"latency_ms":`)
	request("", `"node":"online"`, `"state":{"angle":90}`)
	request(`{"device_id":"servo_curtain","action":"set_angle","angle":0}`, `"state":{"angle":0}`)
	request(`{"device_id":"servo_curtain","action":"set_angle","angle":181}`, `"status_code":2001`)
	request(`{"device_id":"relay_light","action":"set_angle","angle":45}`, `"status_code":2001`)
	cmd.HandleStatus("home/esp32_01/status", []byte(`{"online":false}`))
	request("", `"node":"offline"`, `"state":{"angle":0}`)
	request(`{"device_id":"relay_light","action":"on"}`, `"status_code":4001`, "离线")
	s.Close()
	request("", `"status_code":4001`)
}
