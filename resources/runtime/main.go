package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"time"
)

type RunRequest struct {
	RunID      string         `json:"runId"`
	WorkflowID string         `json:"workflowId"`
	DeviceID   string         `json:"deviceId"`
	Inputs     map[string]any `json:"inputs"`
}

type Event map[string]any

// emit writes exactly one JSON object per line. stdout is the protocol channel;
// send diagnostic logs to stderr instead.
func emit(event Event) error {
	return json.NewEncoder(os.Stdout).Encode(event)
}

func main() {
	scanner := bufio.NewScanner(os.Stdin)
	scanner.Buffer(make([]byte, 4096), 4*1024*1024)

	// This demo handles one request per process. Electron starts a new process
	// for each run, so one JSON line is enough.
	if !scanner.Scan() {
		if err := scanner.Err(); err != nil {
			fmt.Fprintln(os.Stderr, "read stdin:", err)
		}
		os.Exit(2)
	}

	var req RunRequest
	if err := json.Unmarshal(scanner.Bytes(), &req); err != nil {
		_ = emit(Event{"type": "error", "message": "Invalid JSON request: " + err.Error()})
		os.Exit(1)
	}
	if req.WorkflowID == "" {
		_ = emit(Event{"type": "error", "runId": req.RunID, "message": "workflowId is required"})
		os.Exit(1)
	}
	if req.Inputs == nil {
		req.Inputs = map[string]any{}
	}

	if err := emit(Event{
		"type": "started", "runId": req.RunID,
		"workflowId": req.WorkflowID, "deviceId": req.DeviceID,
	}); err != nil {
		fmt.Fprintln(os.Stderr, "write started event:", err)
		os.Exit(1)
	}

	steps := []string{"Input received", "Workflow logic executed", "Result prepared"}
	for i, message := range steps {
		time.Sleep(500 * time.Millisecond) // visible demo progress
		if err := emit(Event{
			"type": "progress", "runId": req.RunID,
			"step": i + 1, "totalSteps": len(steps), "message": message,
		}); err != nil {
			fmt.Fprintln(os.Stderr, "write progress event:", err)
			os.Exit(1)
		}
	}

	result := map[string]any{
		"message":    "Go Runtime received and processed the Launcher input.",
		"workflowId": req.WorkflowID,
		"deviceId":   req.DeviceID,
		"inputs":     req.Inputs,
		"inputCount": len(req.Inputs),
		"runtime":    "go",
		"success":    true,
	}
	if err := emit(Event{"type": "completed", "runId": req.RunID, "result": result}); err != nil {
		fmt.Fprintln(os.Stderr, "write completed event:", err)
		os.Exit(1)
	}
}
