package scriptedit

import "testing"

func TestReplaceUsesUTF16AndPreservesOtherEpisodes(t *testing.T) {
	source := "第一集😀\n第二集结束\n第三集"
	next, delta, err := Replace(source, 6, 11, "新稿😀")
	if err != nil || next != "第一集😀\n新稿😀\n第三集" || delta != -1 {
		t.Fatalf("got %q delta=%d error=%v", next, delta, err)
	}
	if _, _, err := Replace(source, 4, 7, "新"); err != ErrInvalid {
		t.Fatalf("surrogate split accepted: %v", err)
	}
	for _, span := range [][2]int{{-1, 1}, {1, 1}, {1, 100}} {
		if _, _, err := Replace(source, span[0], span[1], "新"); err != ErrInvalid {
			t.Fatal("invalid range accepted")
		}
	}
}

func TestInputValidation(t *testing.T) {
	valid := Input{Action: "draft", Content: "正文", ExpectedSourceVersion: 1, ExpectedDraftHash: Hash("")}
	if err := valid.Validate("same-key"); err != nil {
		t.Fatal(err)
	}
	for _, action := range []string{"invalid", ""} {
		v := valid
		v.Action = action
		if v.Validate("k") == nil {
			t.Fatal("bad action accepted")
		}
	}
	for _, content := range []string{" ", "\x00"} {
		v := valid
		v.Content = content
		if v.Validate("k") == nil {
			t.Fatal("bad content accepted")
		}
	}
	if valid.Validate("bad key") == nil {
		t.Fatal("bad key accepted")
	}
}
