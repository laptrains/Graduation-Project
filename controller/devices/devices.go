// Package devices 让控制台通过已有 MCP 工具查询和控制设备。
package devices

import (
	"context"
	"log"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"GopherAI/common/code"
	"GopherAI/common/mcp/client"
	"GopherAI/common/mcp/server"
	"GopherAI/pkg/device"
	"GopherAI/pkg/devproto"
)

var registry = device.NewRegistry(device.DefaultDevices())

func List(c *gin.Context) {
	ids := registry.IDs()
	args := make([]map[string]any, 0, len(ids))
	for _, id := range ids {
		args = append(args, map[string]any{"device_id": id})
	}
	run(c, server.ToolGetDeviceState, args)
}

func Control(c *gin.Context) {
	var req struct {
		ID     string   `json:"device_id"`
		Action string   `json:"action"`
		Angle  *float64 `json:"angle"`
	}
	if c.ContentType() != "application/json" || c.ShouldBindJSON(&req) != nil {
		c.JSON(http.StatusOK, gin.H{"status_code": code.CodeInvalidParams, "status_msg": "请求参数错误"})
		return
	}
	_, cmd, err := registry.Validate(device.Request{DeviceID: req.ID, Action: req.Action, Angle: req.Angle})
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"status_code": code.CodeInvalidParams, "status_msg": err.Error()})
		return
	}
	args := map[string]any{"device_id": cmd.DeviceID, "action": cmd.Action}
	if angle, ok := cmd.Params[devproto.ParamAngle]; ok {
		args["angle"] = angle
	}
	run(c, server.ToolControlDevice, []map[string]any{args})
}

// 每批请求共享一次 MCP 握手，整个批次有超时，控制请求不自动重试。
func run(c *gin.Context, tool string, args []map[string]any) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 6*time.Second)
	defer cancel()
	fail := func(err error) {
		log.Printf("[devices] %s: %v", tool, err)
		c.JSON(http.StatusOK, gin.H{"status_code": code.CodeServerBusy, "status_msg": "设备服务不可用，状态未知"})
	}
	mc, err := client.NewMCPClient(client.ServerURL())
	if err != nil {
		fail(err)
		return
	}
	defer mc.Close()
	if _, err = mc.Initialize(ctx); err != nil {
		fail(err)
		return
	}
	results := make([]any, 0, len(args))
	for _, arg := range args {
		res, err := mc.CallTool(ctx, tool, arg)
		if err != nil {
			fail(err)
			return
		}
		if res.IsError || res.StructuredContent == nil {
			msg := "设备服务未返回状态，请更新 MCP Server"
			if res.IsError {
				msg = client.ResultText(res)
			}
			c.JSON(http.StatusOK, gin.H{"status_code": code.CodeServerBusy, "status_msg": msg})
			return
		}
		results = append(results, res.StructuredContent)
	}
	if tool == server.ToolControlDevice {
		c.JSON(http.StatusOK, gin.H{"status_code": code.CodeSuccess, "result": results[0]})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status_code": code.CodeSuccess, "devices": results})
}
