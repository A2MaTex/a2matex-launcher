package main

import (
	"bufio"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"syscall"
)

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "Expected Runtime executable and config paths")
		os.Exit(1)
	}
	os.Exit(run(os.Args[1], os.Args[2]))
}

func run(binary, config string) int {
	if err := serve(binary, config); err != nil {
		if exit, ok := err.(*exec.ExitError); ok {
			return exit.ExitCode()
		}
		fmt.Fprintln(os.Stderr, "Runtime host:", err)
		return 1
	}
	return 0
}

func serve(binary, config string) error {
	commandRead, commandWrite, err := os.Pipe()
	if err != nil {
		return err
	}
	defer commandRead.Close()
	defer commandWrite.Close()
	readyRead, readyWrite, err := os.Pipe()
	if err != nil {
		return err
	}
	defer readyRead.Close()
	defer readyWrite.Close()

	handles := []syscall.Handle{syscall.Handle(commandRead.Fd()), syscall.Handle(readyWrite.Fd())}
	for _, handle := range handles {
		if err := syscall.SetHandleInformation(handle, syscall.HANDLE_FLAG_INHERIT, syscall.HANDLE_FLAG_INHERIT); err != nil {
			return err
		}
	}
	cmd := exec.Command(binary, "--config", config,
		"--owner-command-pipe", strconv.FormatUint(uint64(handles[0]), 10),
		"--owner-ready-pipe", strconv.FormatUint(uint64(handles[1]), 10))
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, AdditionalInheritedHandles: handles}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		return err
	}
	commandRead.Close()
	readyWrite.Close()

	go func() {
		defer commandWrite.Close()
		frame, err := bufio.NewReaderSize(os.Stdin, 32).ReadSlice('\n')
		if err == nil && string(frame) == "shutdown\n" {
			_, _ = commandWrite.Write(frame)
		}
	}()
	if frame, err := bufio.NewReaderSize(readyRead, 1024).ReadSlice('\n'); err == nil {
		if _, err := os.Stdout.Write(frame); err != nil {
			commandWrite.Close()
		}
	} else {
		commandWrite.Close()
	}
	return cmd.Wait()
}
