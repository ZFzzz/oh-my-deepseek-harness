package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func TestFrames(t *testing.T) {
	var input, output bytes.Buffer
	const request = `{"op":"status"}`
	if err := binary.Write(&input, binary.LittleEndian, uint32(len(request))); err != nil {
		t.Fatal(err)
	}
	input.WriteString(request)
	if err := serve(&input, bufio.NewWriter(&output), func(data []byte) []byte { return data }); err != io.EOF {
		t.Fatalf("unexpected stream end: %v", err)
	}
	var size uint32
	if err := binary.Read(&output, binary.LittleEndian, &size); err != nil || size != uint32(len(request)) || output.String() != request {
		t.Fatalf("unexpected response frame: length=%d body=%q error=%v", size, output.String(), err)
	}
	if err := binary.Write(&input, binary.LittleEndian, uint32(maxMessage+1)); err != nil {
		t.Fatal(err)
	}
	if err := serve(&input, bufio.NewWriter(&output), func(_ []byte) []byte {
		t.Error("oversized input must never be forwarded")
		return nil
	}); err == nil {
		t.Fatal("expected oversized frame rejection")
	}
}

func TestAttachmentCapability(t *testing.T) {
	result := forward(nil, "", []byte(`{"op":"connector-capabilities"}`))
	if !bytes.Equal(result, []byte(`{"ok":true,"value":{"promptImages":true,"figmaDesign":true}}`)) {
		t.Fatalf("unexpected connector capabilities: %s", result)
	}
}

func TestForward(t *testing.T) {
	token := strings.Repeat("a", 64)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/chrome" || r.Header.Get("Authorization") != "Bearer "+token {
			t.Error("invalid desktop request")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"ok":true,"value":{"ready":true}}`)
	}))
	defer server.Close()
	target, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	port, err := strconv.Atoi(target.Port())
	if err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(map[string]any{"port": port, "token": token})
	if err != nil {
		t.Fatal(err)
	}
	discovery := filepath.Join(t.TempDir(), "desktop.json")
	if err := os.WriteFile(discovery, data, 0600); err != nil {
		t.Fatal(err)
	}
	if result := forward(server.Client(), discovery, []byte(`{"op":"status"}`)); !bytes.Contains(result, []byte(`"ready":true`)) {
		t.Fatalf("unexpected desktop response %s", result)
	}
	if err := os.Remove(discovery); err != nil {
		t.Fatal(err)
	}
	if result := forward(server.Client(), discovery, []byte(`{"op":"status"}`)); !bytes.Equal(result, unavailable) {
		t.Fatalf("unexpected missing desktop response %s", result)
	}
}
