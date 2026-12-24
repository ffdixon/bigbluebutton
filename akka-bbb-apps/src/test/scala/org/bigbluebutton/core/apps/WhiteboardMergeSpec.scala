package org.bigbluebutton.core.apps

import org.scalatest.flatspec.AnyFlatSpec

// How an annotation update is merged into the stored annotation.
class WhiteboardMergeSpec extends AnyFlatSpec {
  import WhiteboardModel.deepMerge

  private def segment(x: Int): Map[String, Any] = Map("type" -> "free", "points" -> List(Map("x" -> x, "y" -> 0)))

  private def withProps(props: Map[String, Any]): Map[String, Any] = Map("id" -> "shape:a", "props" -> props)

  behavior of "merging an annotation update"

  it should "replace an array whole (finding C)" in {
    val merged = deepMerge(withProps(Map("segments" -> List(segment(1)))), withProps(Map("segments" -> List(segment(2)))))
    assert(merged == withProps(Map("segments" -> List(segment(2)))))
  }

  it should "keep a key the update leaves out (finding D)" in {
    assert(deepMerge(withProps(Map("a" -> 1, "b" -> 2)), withProps(Map("a" -> 1))) == withProps(Map("a" -> 1, "b" -> 2)))
  }
}
