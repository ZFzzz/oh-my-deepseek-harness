// Chrome starts the connector with native-messaging stdio. The connector forwards
// only to the desktop's ephemeral loopback address for the current OS user.
package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const extensionOrigin = "chrome-extension://cjfldfdnnbiegdoecpknfjjeaclbcemh/"
const maxMessage = 1280 * 1024
const maxResponse = 512 * 1024

var unavailable = []byte(`{"ok":false,"error":"desktop-unavailable"}`)

func main() {
	if len(os.Args) < 2 || os.Args[1] != extensionOrigin {
		fmt.Fprintln(os.Stderr, "nousquest: unexpected Chrome extension origin")
		return
	}
	config, err := os.UserConfigDir()
	if err != nil {
		fmt.Fprintln(os.Stderr, "nousquest: cannot resolve the user's configuration directory")
		return
	}
	client := &http.Client{
		Transport: &http.Transport{Proxy: nil},
		Timeout:   3 * time.Minute,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	reader, writer := bufio.NewReader(os.Stdin), bufio.NewWriter(os.Stdout)
	if err := serve(reader, writer, func(data []byte) []byte {
		return forward(client, filepath.Join(config, "nousquest-chrome", "desktop.json"), data)
	}); err != nil && !errors.Is(err, io.EOF) {
		fmt.Fprintln(os.Stderr, "nousquest: native messaging stream closed:", err)
	}
}

func serve(reader io.Reader, writer *bufio.Writer, request func([]byte) []byte) error {
	for {
		var size uint32
		if err := binary.Read(reader, binary.LittleEndian, &size); err != nil {
			return err
		}
		if size < 1 || size > maxMessage {
			return errors.New("invalid request length")
		}
		body := make([]byte, size)
		if _, err := io.ReadFull(reader, body); err != nil {
			return err
		}
		response := request(body)
		if err := binary.Write(writer, binary.LittleEndian, uint32(len(response))); err != nil {
			return err
		}
		if _, err := writer.Write(response); err != nil {
			return err
		}
		if err := writer.Flush(); err != nil {
			return err
		}
	}
}

func forward(client *http.Client, discovery string, body []byte) []byte {
	var frame struct {
		Op string `json:"op"`
	}
	if json.Unmarshal(body, &frame) == nil && frame.Op == "connector-capabilities" {
		return []byte(`{"ok":true,"value":{"promptImages":true,"figmaDesign":true}}`)
	}
	var endpoint struct {
		Port  int    `json:"port"`
		Token string `json:"token"`
	}
	file, err := os.Open(discovery)
	if err != nil {
		return unavailable
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, 1025))
	if err != nil || len(data) > 1024 || json.Unmarshal(data, &endpoint) != nil || endpoint.Port < 1 || endpoint.Port > 65535 || len(endpoint.Token) != 64 {
		return unavailable
	}
	if _, err := hex.DecodeString(endpoint.Token); err != nil {
		return unavailable
	}
	url := "http://127.0.0.1:" + strconv.Itoa(endpoint.Port) + "/chrome"
	req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return unavailable
	}
	req.Header.Set("Authorization", "Bearer "+endpoint.Token)
	req.Header.Set("Content-Type", "application/json")
	response, err := client.Do(req)
	if err != nil {
		return unavailable
	}
	defer response.Body.Close()
	if !strings.HasPrefix(response.Header.Get("Content-Type"), "application/json") {
		return unavailable
	}
	result, err := io.ReadAll(io.LimitReader(response.Body, maxResponse+1))
	if err != nil || len(result) > maxResponse || !json.Valid(result) {
		return unavailable
	}
	return result
}
